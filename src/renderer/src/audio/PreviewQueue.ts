import type { AudioSampleProvider } from '@shared/PlayerTypes'
import type { AudioSourceId } from '@shared/ProjectTypes'
import type { TrackRenderPlan } from '@shared/audio/AudioRenderPlan'
import { renderTrackBlock } from '@shared/audio/TrackBlockRenderer'
import { sendPcmChunk } from './AudioPlayerWorklet'

export const PREVIEW_RATE = 48_000
export const TARGET_FRAMES = PREVIEW_RATE * 2
export const REFILL_FRAMES = PREVIEW_RATE * 1.5
export const MAX_FRAMES = PREVIEW_RATE * 3
const READ_FRAMES = 4096

export interface QueuePlan {
  generation: number
  plan: TrackRenderPlan
  startFrame: number
  endFrame: number
}

export type RefillReport =
  | { type: 'prefilled'; requestId: number }
  | { type: 'error'; message: string }
  | {
      type: 'metrics'
      maximumQueuedFrames: number
      maximumReadFrames: number
      maximumInFlightFrames: number
      acceptedFrames: number
      underruns: number
    }

export class PreviewQueue {
  private readonly controller = new AbortController()
  private readonly plannedFrames: number
  private outputFrame: number
  private sentFrames = 0
  private acknowledgedFrames = 0
  private queuedFrames = 0
  private filling = false
  private prefill: number | null = null
  private ended = false
  private maximumQueuedFrames = 0
  private maximumReadFrames = 0
  private maximumInFlightFrames = 0

  constructor(
    private readonly config: QueuePlan,
    private readonly port: Pick<MessagePort, 'postMessage'>,
    private readonly providers: ReadonlyMap<AudioSourceId, AudioSampleProvider>,
    private readonly prepared: Pick<AudioSampleProvider, 'readFrames'> | undefined,
    private readonly report: (report: RefillReport) => void,
  ) {
    this.outputFrame = config.startFrame
    this.plannedFrames = Math.max(0, config.endFrame - config.startFrame)
  }

  receive(data: Record<string, unknown>): void {
    if (data.generation !== this.config.generation || this.controller.signal.aborted) return
    if (data.type === 'depth' || data.type === 'need-data') {
      this.queuedFrames = Number(data.queuedFrames)
      if (data.type === 'depth')
        this.acknowledgedFrames = Math.min(
          this.sentFrames,
          Math.max(this.acknowledgedFrames, Number(data.acceptedFrames)),
        )
      this.checkPrefill()
      if (data.type === 'need-data' || this.prefill !== null) void this.fill()
      this.reportMetrics()
    } else if (data.type === 'underrun') {
      this.reportMetrics(0, 1)
    } else if (data.type === 'overflow') {
      this.fail(new Error('AudioWorklet queue exceeded its hard maximum'))
    }
  }

  requestPrefill(requestId: number): void {
    this.prefill = requestId
    this.checkPrefill()
    void this.fill()
  }

  start(): void {
    void this.fill()
  }

  close(): void {
    this.controller.abort()
  }

  private checkPrefill(): void {
    const consumed = this.acknowledgedFrames - this.queuedFrames
    if (
      this.prefill !== null &&
      this.queuedFrames >= Math.min(TARGET_FRAMES, Math.max(0, this.plannedFrames - consumed))
    ) {
      const requestId = this.prefill
      this.prefill = null
      this.report({ type: 'prefilled', requestId })
    }
  }

  private async fill(): Promise<void> {
    if (this.filling || this.controller.signal.aborted) return
    this.filling = true
    const { generation, endFrame, plan } = this.config
    const signal = this.controller.signal
    try {
      while (this.outputFrame < endFrame) {
        const reserved = this.queuedFrames + this.sentFrames - this.acknowledgedFrames
        const count = Math.min(READ_FRAMES, endFrame - this.outputFrame, TARGET_FRAMES - reserved)
        if (count <= 0) break
        const channels = this.prepared
          ? (await this.prepared.readFrames(this.outputFrame, count, signal)).channels
          : await renderTrackBlock(plan, this.outputFrame, count, this.providers, signal)
        signal.throwIfAborted()
        this.sentFrames += count
        this.outputFrame += count
        sendPcmChunk(this.port, {
          type: 'pcm',
          generation,
          channels,
          gain: 1,
          final: this.outputFrame === endFrame,
        })
        this.reportMetrics(count)
      }
      if (!this.ended && this.outputFrame >= endFrame) {
        this.ended = true
        this.port.postMessage({ type: 'end', generation })
      }
    } catch (error) {
      if (!signal.aborted) this.fail(error)
    } finally {
      this.filling = false
    }
  }

  private reportMetrics(maximumReadFrames = 0, underruns = 0) {
    const inFlightFrames = this.sentFrames - this.acknowledgedFrames
    if (
      !underruns &&
      this.queuedFrames <= this.maximumQueuedFrames &&
      inFlightFrames <= this.maximumInFlightFrames &&
      maximumReadFrames <= this.maximumReadFrames
    )
      return
    this.maximumQueuedFrames = Math.max(this.maximumQueuedFrames, this.queuedFrames)
    this.maximumReadFrames = Math.max(this.maximumReadFrames, maximumReadFrames)
    this.maximumInFlightFrames = Math.max(this.maximumInFlightFrames, inFlightFrames)
    this.report({
      type: 'metrics',
      maximumQueuedFrames: this.maximumQueuedFrames,
      maximumReadFrames: this.maximumReadFrames,
      maximumInFlightFrames: this.maximumInFlightFrames,
      acceptedFrames: this.acknowledgedFrames,
      underruns,
    })
  }

  private fail(error: unknown) {
    this.report({ type: 'error', message: error instanceof Error ? error.message : String(error) })
    this.close()
  }
}
