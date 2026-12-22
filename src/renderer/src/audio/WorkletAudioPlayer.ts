import { trackGain } from '@shared/TrackEffects'
import { PreparedTrackProvider } from './PreparedTrackProvider'
import { hasSamePlaybackStructure } from './PlaybackStructure'
import type { AudioSourceId, Track } from '@shared/ProjectTypes'
import type {
  AudioSampleProvider,
  RenderAudioPlayer,
  PlaybackMode,
  PlaybackDiagnostics,
} from '@shared/PlayerTypes'
import { WORKLET_CODE } from './AudioPlayerWorklet'
import { buildAudioRenderPlan } from '@shared/audio/AudioRenderPlanBuilder'
import type { TrackRenderPlan } from '@shared/audio/AudioRenderPlan'
import {
  MAX_FRAMES,
  PREVIEW_RATE as SAMPLE_RATE,
  REFILL_FRAMES,
  TARGET_FRAMES,
  type RefillReport,
} from './PreviewQueue'
import { WorkerPreviewRefill, type PreparedPreview, type PreviewRefill } from './PreviewRefill'

interface TrackQueue {
  trackId: string
  node: AudioWorkletNode
  gain: GainNode
  generation: number
  controller: AbortController
  attachment: Promise<void>
  failure?: Error
  prefillWaiter: PrefillWaiter | null
}

interface PrefillWaiter {
  requestId: number
  resolve: () => void
  reject: (error: Error) => void
}

export class WorkletAudioPlayer implements RenderAudioPlayer {
  constructor(
    private readonly preparation: Pick<
      PreparedTrackProvider,
      'prepare' | 'dispose' | 'retainTracks'
    > = new PreparedTrackProvider(),
    private readonly refill: PreviewRefill = new WorkerPreviewRefill(),
  ) {}
  private context: AudioContext | null = null
  private contextInitialization: Promise<void> | null = null
  private contextLifecycle = 0
  private destroyed = false
  private destruction: Promise<void> | null = null
  private providers = new Map<AudioSourceId, AudioSampleProvider>()
  private tracks: Track[] = []
  private mode: PlaybackMode = 'timeline'
  private planMode: PlaybackMode = 'timeline'
  private renderPlan = buildAudioRenderPlan([], 'timeline')
  private queues = new Map<string, TrackQueue>()
  private playing = false
  private currentTime = 0
  private duration = 0
  private startedAt: number | null = null
  private awaitingStart = false
  private playIntent = 0
  private playbackStartId = 0
  private positionAtStart = 0
  private animationFrame: number | null = null
  private rebuildToken = 0
  private queueGeneration = 0
  private prefillRequest = 0
  private readonly traceQueues =
    typeof sessionStorage !== 'undefined' &&
    sessionStorage.getItem('redencut:trace-preview') === '1'
  private diagnostics: PlaybackDiagnostics = {
    underruns: 0,
    maximumQueuedFrames: 0,
    maximumReadFrames: 0,
  }
  private timeCallbacks = new Set<(time: number) => void>()
  private stateCallbacks = new Set<(playing: boolean) => void>()
  private durationCallbacks = new Set<(duration: number) => void>()
  private endedCallbacks = new Set<() => void>()
  private preparationCallbacks = new Set<(preparing: boolean) => void>()
  private errorCallbacks = new Set<(error: Error) => void>()

  async registerAudioSource(id: AudioSourceId, samples: AudioSampleProvider): Promise<void> {
    if (this.destroyed) throw createAbortError()
    if (id !== samples.audioSourceId) throw new Error('Audio source provider identity mismatch')
    if (samples.sampleRate !== SAMPLE_RATE) throw new Error('Audio source cache must use 48000 Hz')
    this.providers.set(id, samples)
    this.refill.register(samples)
  }

  removeAudioSource(id: AudioSourceId): void {
    this.providers.delete(id)
    this.refill.remove(id)
  }

  setTracks(tracks: Track[]): void {
    if (this.destroyed) return
    const volumeOnlyChange =
      this.planMode === this.mode && hasSamePlaybackStructure(this.tracks, tracks)
    if (this.context && !volumeOnlyChange) this.suspendForRebuild('composition')
    this.planMode = this.mode
    this.tracks = tracks
    if (volumeOnlyChange) {
      for (const track of tracks) {
        const queue = this.queues.get(track.id)
        if (queue) queue.gain.gain.value = track.volume * trackGain(track)
      }
      return
    }
    this.renderPlan = buildAudioRenderPlan(tracks, this.mode)
    void this.preparation
      .retainTracks(
        this.renderPlan.tracks.filter((track) => track.normalize).map((track) => track.trackId),
      )
      .catch((error) => this.emitError(error))
    const nextDuration = this.renderPlan.durationFrames / SAMPLE_RATE
    if (nextDuration !== this.duration) {
      this.duration = nextDuration
      this.durationCallbacks.forEach((callback) => callback(nextDuration))
    }
    if (this.context) {
      this.currentTime = Math.min(this.currentTime, this.duration)
      void this.rebuildQueues(this.currentTime).catch((error) => this.emitError(error))
    }
  }

  setPlaybackMode(mode: PlaybackMode): void {
    if (mode === this.mode) return
    this.mode = mode
    this.setTracks(this.tracks)
  }

  async play(): Promise<void> {
    if (this.destroyed) return
    if (this.playing) return
    const playIntent = ++this.playIntent
    this.startedAt = null
    this.awaitingStart = false
    this.playing = true
    this.stateCallbacks.forEach((callback) => callback(true))
    const lifecycleToken = this.rebuildToken
    try {
      await this.ensureContext()
      if (playIntent !== this.playIntent || lifecycleToken !== this.rebuildToken || !this.playing)
        return
      if (this.queues.size === 0) {
        await this.rebuildQueues(this.currentTime)
        return
      }
      const rebuildToken = this.rebuildToken
      await Promise.all([...this.queues.values()].map((queue) => this.waitForPrefill(queue)))
      if (playIntent !== this.playIntent || rebuildToken !== this.rebuildToken || !this.playing)
        return
      if (this.context!.state === 'suspended') await this.context!.resume()
      if (playIntent !== this.playIntent || rebuildToken !== this.rebuildToken || !this.playing)
        return
      this.startedAt = null
      this.positionAtStart = this.currentTime
      this.postPlay()
      this.startClock()
    } catch (error) {
      if (playIntent !== this.playIntent || isAbortError(error)) return
      this.retireQueues()
      if (this.playing) {
        this.playing = false
        this.stateCallbacks.forEach((callback) => callback(false))
      }
      this.emitError(error)
      throw error
    }
  }

  pause(): void {
    if (!this.playing) return
    this.playIntent++
    this.updateTime()
    this.startedAt = null
    this.awaitingStart = false
    this.playing = false
    for (const queue of this.queues.values()) {
      this.cancelPrefill(queue)
      queue.node.port.postMessage({ type: 'pause' })
    }
    this.stopClock()
    this.stateCallbacks.forEach((callback) => callback(false))
  }

  async playPause(): Promise<void> {
    if (this.playing) this.pause()
    else await this.play()
  }

  seekTo(outputTime: number): void {
    if (this.destroyed) return
    this.suspendForRebuild('seek')
    this.currentTime = Math.max(0, Math.min(this.duration, outputTime))
    this.timeCallbacks.forEach((callback) => callback(this.currentTime))
    void this.rebuildQueues(this.currentTime).catch((error) => this.emitError(error))
  }

  getCurrentTime(): number {
    this.updateTime()
    return this.currentTime
  }

  getDuration(): number {
    return this.duration
  }

  isPlaying(): boolean {
    return this.playing
  }

  getDiagnostics(): PlaybackDiagnostics {
    return { ...this.diagnostics }
  }

  onTimeUpdate(callback: (time: number) => void): () => void {
    this.timeCallbacks.add(callback)
    return () => this.timeCallbacks.delete(callback)
  }
  onPlayStateChange(callback: (playing: boolean) => void): () => void {
    this.stateCallbacks.add(callback)
    return () => this.stateCallbacks.delete(callback)
  }
  onDurationChange(callback: (duration: number) => void): () => void {
    this.durationCallbacks.add(callback)
    return () => this.durationCallbacks.delete(callback)
  }
  onEnded(callback: () => void): () => void {
    this.endedCallbacks.add(callback)
    return () => this.endedCallbacks.delete(callback)
  }
  onPreparationStateChange(callback: (preparing: boolean) => void): () => void {
    this.preparationCallbacks.add(callback)
    return () => this.preparationCallbacks.delete(callback)
  }

  onError(callback: (error: Error) => void): () => void {
    this.errorCallbacks.add(callback)
    return () => this.errorCallbacks.delete(callback)
  }

  destroy(): Promise<void> {
    if (this.destruction) return this.destruction
    this.destroyed = true
    this.preparationCallbacks.forEach((callback) => callback(false))
    this.rebuildToken++
    this.contextLifecycle++
    this.pause()
    this.retireQueues()
    this.refill.dispose()
    this.providers.clear()
    const context = this.context
    const initialization = this.contextInitialization
    this.context = null
    const teardown = [
      this.preparation.dispose(),
      context ? Promise.resolve().then(() => context.close()) : Promise.resolve(),
    ]
    if (initialization) teardown.push(initialization)
    this.destruction = Promise.allSettled(teardown).then((results) => {
      const failure = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === 'rejected' && !isAbortError(result.reason),
      )
      if (failure) throw failure.reason
    })
    return this.destruction
  }

  private async ensureContext(): Promise<void> {
    if (this.destroyed) throw createAbortError()
    if (this.context) return
    let initialization = this.contextInitialization
    if (!initialization) {
      const context = new AudioContext({ sampleRate: SAMPLE_RATE })
      initialization = this.initializeContext(context, this.contextLifecycle)
      this.contextInitialization = initialization
    }
    try {
      await initialization
    } finally {
      if (this.contextInitialization === initialization) this.contextInitialization = null
    }
  }

  private async initializeContext(context: AudioContext, lifecycle: number): Promise<void> {
    if (context.sampleRate !== SAMPLE_RATE) {
      await context.close()
      throw new Error('Audio device could not create the required 48000 Hz context')
    }
    const blobUrl = URL.createObjectURL(
      new Blob([WORKLET_CODE], { type: 'application/javascript' }),
    )
    try {
      await context.audioWorklet.addModule(blobUrl)
      if (this.destroyed || lifecycle !== this.contextLifecycle) throw createAbortError()
      this.context = context
    } catch (error) {
      await context.close()
      throw error
    } finally {
      URL.revokeObjectURL(blobUrl)
    }
  }

  private async rebuildQueues(fromTime: number): Promise<void> {
    const rebuildToken = ++this.rebuildToken
    const playIntent = this.playIntent
    await this.ensureContext()
    if (rebuildToken !== this.rebuildToken) return
    this.retireQueues()
    const preparationTracks = this.tracks
    const preparationMode = this.mode
    const plans = this.renderPlan.tracks
    const preparing = plans.some((plan) => plan.normalize)
    if (preparing) this.preparationCallbacks.forEach((callback) => callback(true))
    let prepared: (PreparedPreview | undefined)[]
    try {
      prepared = await Promise.all(
        plans.map((plan) =>
          plan.normalize
            ? this.preparation.prepare(preparationTracks, plan.trackId, preparationMode)
            : Promise.resolve(undefined),
        ),
      )
    } catch (error) {
      if (rebuildToken !== this.rebuildToken || this.destroyed) return
      throw error
    } finally {
      if (rebuildToken === this.rebuildToken)
        this.preparationCallbacks.forEach((callback) => callback(false))
    }
    if (rebuildToken !== this.rebuildToken || this.destroyed) return
    for (const [index, plan] of plans.entries())
      this.createQueue(plan, Math.round(fromTime * SAMPLE_RATE), prepared[index])
    if (playIntent !== this.playIntent || rebuildToken !== this.rebuildToken || !this.playing)
      return
    await Promise.all([...this.queues.values()].map((queue) => this.waitForPrefill(queue)))
    if (playIntent === this.playIntent && rebuildToken === this.rebuildToken && this.playing) {
      if (this.context!.state === 'suspended') await this.context!.resume()
      if (playIntent !== this.playIntent || rebuildToken !== this.rebuildToken || !this.playing)
        return
      this.postPlay()
      this.positionAtStart = this.currentTime
      this.startedAt = null
      this.startClock()
    }
  }

  private createQueue(plan: TrackRenderPlan, startFrame: number, prepared?: PreparedPreview): void {
    const track = this.tracks.find((candidate) => candidate.id === plan.trackId)!
    const context = this.context!
    const channelCount = Math.max(
      1,
      ...plan.contributions.map(
        (contribution) => this.providers.get(contribution.source.audioSourceId)?.channels ?? 1,
      ),
    )
    const node = new AudioWorkletNode(context, 'redencut-player', {
      numberOfOutputs: 1,
      outputChannelCount: [channelCount],
      processorOptions: {
        maxFrames: MAX_FRAMES,
        targetFrames: TARGET_FRAMES,
        refillFrames: REFILL_FRAMES,
      },
    })
    const gain = context.createGain()
    gain.gain.value = track.volume * trackGain(track)
    node.connect(gain)
    gain.connect(context.destination)
    const queue: TrackQueue = {
      trackId: plan.trackId,
      node,
      gain,
      generation: ++this.queueGeneration,
      controller: new AbortController(),
      attachment: Promise.resolve(),
      prefillWaiter: null,
    }
    this.queues.set(track.id, queue)
    this.traceQueue(queue, 'activate', {
      startFrame,
      endFrame: this.renderPlan.durationFrames,
      prepared: Boolean(prepared),
    })
    node.port.onmessage = ({ data }) => this.onQueueMessage(queue, data)
    queue.attachment = this.refill.attach(
      { plan, startFrame, endFrame: this.renderPlan.durationFrames, generation: queue.generation },
      node.port,
      prepared,
      queue.controller.signal,
      (report) => this.onRefillReport(queue, report),
    )
    void queue.attachment.catch((error) => {
      if (!queue.controller.signal.aborted && !this.playing) this.emitError(error)
    })
  }

  private postPlay(): void {
    this.awaitingStart = true
    const startId = ++this.playbackStartId
    for (const queue of this.queues.values()) queue.node.port.postMessage({ type: 'play', startId })
  }

  private onQueueMessage(queue: TrackQueue, data: Record<string, number | string>): void {
    if (data.type === 'retired' && queue.controller.signal.aborted) {
      this.traceQueue(queue, 'retired', data)
      queue.node.port.onmessage = null
      queue.node.port.close()
      return
    }
    if (queue.controller.signal.aborted || data.generation !== queue.generation) return
    if (data.type === 'started') this.traceQueue(queue, 'started', data)
    if (
      data.type === 'started' &&
      data.startId === this.playbackStartId &&
      this.playing &&
      this.awaitingStart &&
      this.context
    ) {
      this.awaitingStart = false
      this.startedAt = this.context.currentTime
    }
  }

  private onRefillReport(queue: TrackQueue, report: RefillReport): void {
    if (queue.controller.signal.aborted) return
    if (report.type === 'prefilled') {
      if (queue.prefillWaiter?.requestId === report.requestId) {
        queue.prefillWaiter.resolve()
        queue.prefillWaiter = null
      }
    } else if (report.type === 'metrics') {
      this.traceQueue(queue, 'metrics', report)
      this.diagnostics.maximumReadFrames = Math.max(
        this.diagnostics.maximumReadFrames,
        report.maximumReadFrames,
      )
      this.diagnostics.maximumQueuedFrames = Math.max(
        this.diagnostics.maximumQueuedFrames,
        report.maximumQueuedFrames,
      )
      this.diagnostics.underruns += report.underruns
    } else {
      const error = new Error(report.message)
      queue.failure = error
      queue.prefillWaiter?.reject(error)
      const startupFailure = this.playing && !this.awaitingStart && this.startedAt === null
      queue.prefillWaiter = null
      if (!startupFailure) {
        this.emitError(error)
        this.retireQueues()
      }
    }
  }

  private updateTime(): void {
    if (!this.playing || this.startedAt === null || !this.context) return
    this.currentTime = Math.min(
      this.duration,
      this.positionAtStart + this.context.currentTime - this.startedAt,
    )
  }

  private suspendForRebuild(reason: string): void {
    this.rebuildToken++
    if (this.playing) this.updateTime()
    this.retireQueues(reason)
    this.positionAtStart = this.currentTime
    this.startedAt = null
    this.awaitingStart = false
    this.stopClock()
  }

  private retireQueues(reason = 'teardown'): void {
    for (const queue of this.queues.values()) {
      queue.gain.gain.value = 0
      queue.node.disconnect()
      queue.gain.disconnect()
      this.traceQueue(queue, 'invalidate', { reason })
      this.cancelPrefill(queue)
      queue.controller.abort()
      queue.node.port.postMessage({ type: 'close-refill' })
      // Disconnecting the audio graph leaves the control port and its queue callback live.
      // Only diagnostic tracing needs the processor's final acknowledgement.
      if (!this.traceQueues) {
        queue.node.port.onmessage = null
        queue.node.port.close()
      }
      this.refill.retire(queue.generation)
    }
    this.queues.clear()
  }

  private traceQueue(queue: TrackQueue, type: string, payload: object): void {
    if (!this.traceQueues) return
    window.dispatchEvent(
      new CustomEvent('redencut:preview-queue', {
        detail: {
          ...payload,
          type,
          generation: queue.generation,
          trackId: queue.trackId,
          observedAt: performance.now(),
          outputClock: this.context?.getOutputTimestamp?.(),
        },
      }),
    )
  }

  private startClock(): void {
    this.stopClock()
    const tick = () => {
      if (!this.playing) return
      this.updateTime()
      this.timeCallbacks.forEach((callback) => callback(this.currentTime))
      if (this.currentTime >= this.duration) {
        this.playing = false
        this.stateCallbacks.forEach((callback) => callback(false))
        this.endedCallbacks.forEach((callback) => callback())
        return
      }
      this.animationFrame = requestAnimationFrame(tick)
    }
    this.animationFrame = requestAnimationFrame(tick)
  }

  private stopClock(): void {
    if (this.animationFrame !== null) cancelAnimationFrame(this.animationFrame)
    this.animationFrame = null
  }

  private emitError(error: unknown): void {
    if (isAbortError(error)) return
    this.pause()
    const resolved = error instanceof Error ? error : new Error(String(error))
    this.errorCallbacks.forEach((callback) => callback(resolved))
  }

  private async waitForPrefill(queue: TrackQueue): Promise<void> {
    await queue.attachment
    queue.controller.signal.throwIfAborted()
    if (queue.failure) throw queue.failure
    this.cancelPrefill(queue)
    const requestId = ++this.prefillRequest
    return new Promise<void>((resolve, reject) => {
      queue.prefillWaiter = { requestId, resolve, reject }
      this.refill.prefill(queue.generation, requestId)
    })
  }

  private cancelPrefill(queue: TrackQueue): void {
    const waiter = queue.prefillWaiter
    if (!waiter) return
    queue.prefillWaiter = null
    waiter.reject(createAbortError())
  }
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  )
}

function createAbortError(): Error {
  const error = new Error('AudioWorklet prefill was cancelled')
  error.name = 'AbortError'
  return error
}
