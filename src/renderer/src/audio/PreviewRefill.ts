import type { AudioSampleProvider } from '@shared/PlayerTypes'
import type { AudioSourceId } from '@shared/ProjectTypes'
import type { QueuePlan, RefillReport } from './PreviewQueue'
import { ContinuousPcmSampleProvider } from './samples/ContinuousPcmSampleProvider'

export type SourceDescriptor = ContinuousPcmSampleProvider['descriptor']
export type PreparedPreview = AudioSampleProvider & {
  openReadPort?: (signal: AbortSignal) => Promise<MessagePort>
}

export interface PreviewRefill {
  register(samples: AudioSampleProvider): void
  remove(sourceId: AudioSourceId): void
  attach(
    config: QueuePlan,
    control: MessagePort,
    prepared: PreparedPreview | undefined,
    signal: AbortSignal,
    report: (report: RefillReport) => void,
  ): Promise<void>
  prefill(generation: number, requestId: number): void
  retire(generation: number): void
  dispose(): void
}

export type PreviewWorkerCommand =
  | { type: 'register'; descriptor: SourceDescriptor }
  | { type: 'remove'; sourceId: AudioSourceId }
  | { type: 'attach'; config: QueuePlan; audioPort: MessagePort; preparedPort?: MessagePort }
  | { type: 'prefill'; generation: number; requestId: number }
  | { type: 'retire'; generation: number }

export type PreviewWorkerReport = RefillReport & { generation: number }

export class WorkerPreviewRefill implements PreviewRefill {
  private worker: Worker | undefined
  private readonly descriptors = new Map<AudioSourceId, SourceDescriptor>()
  private readonly listeners = new Map<number, (report: RefillReport) => void>()
  private failure: Error | undefined

  register(samples: AudioSampleProvider): void {
    const { audioSourceId, sampleRate, channels, frameCount } = samples
    const descriptor =
      samples instanceof ContinuousPcmSampleProvider
        ? samples.descriptor
        : { audioSourceId, sampleRate, channels, frameCount }
    this.descriptors.set(audioSourceId, descriptor)
    this.post({ type: 'register', descriptor })
  }

  remove(sourceId: AudioSourceId): void {
    this.descriptors.delete(sourceId)
    this.post({ type: 'remove', sourceId })
  }

  async attach(
    config: QueuePlan,
    control: MessagePort,
    prepared: PreparedPreview | undefined,
    signal: AbortSignal,
    report: (report: RefillReport) => void,
  ): Promise<void> {
    if (prepared && !prepared.openReadPort) throw new Error('Missing prepared audio connection')
    const preparedPort = await prepared?.openReadPort?.(signal)
    try {
      signal.throwIfAborted()
      this.ensureWorker()
      const { port1, port2 } = new MessageChannel()
      const { generation } = config
      control.postMessage({ type: 'connect-refill', generation, port: port1 }, [port1])
      this.listeners.set(generation, report)
      this.post(
        { type: 'attach', config, audioPort: port2, preparedPort },
        preparedPort ? [port2, preparedPort] : [port2],
      )
    } catch (error) {
      preparedPort?.close()
      throw error
    }
  }

  prefill(generation: number, requestId: number): void {
    this.post({ type: 'prefill', generation, requestId })
  }

  retire(generation: number): void {
    this.listeners.delete(generation)
    this.post({ type: 'retire', generation })
  }

  dispose(): void {
    this.worker?.terminate()
    this.worker = undefined
    this.descriptors.clear()
    this.listeners.clear()
  }

  private ensureWorker(): void {
    if (this.failure) throw this.failure
    if (this.worker) return
    const worker = new Worker(new URL('./PreviewRefillWorker.ts', import.meta.url), {
      type: 'module',
    })
    this.worker = worker
    worker.onmessage = ({ data }: MessageEvent<PreviewWorkerReport>) =>
      this.listeners.get(data.generation)?.(data)
    worker.onerror = () => {
      this.failure = new Error('Audio preview worker failed')
      for (const report of this.listeners.values())
        report({ type: 'error', message: this.failure.message })
      this.dispose()
    }
    for (const descriptor of this.descriptors.values()) this.post({ type: 'register', descriptor })
  }

  private post(message: PreviewWorkerCommand, transfer: Transferable[] = []): void {
    this.worker?.postMessage(message, transfer)
  }
}
