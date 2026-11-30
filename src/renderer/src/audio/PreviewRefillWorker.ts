import type { AudioSourceId } from '@shared/ProjectTypes'
import type { AudioSampleChunk, AudioSampleProvider } from '@shared/PlayerTypes'
import type { PreparedPcmReadResponse } from '@shared/PreparedAudioTypes'
import type { PreviewWorkerCommand, PreviewWorkerReport } from './PreviewRefill'
import { PreviewQueue } from './PreviewQueue'
import { ContinuousPcmSampleProvider } from './samples/ContinuousPcmSampleProvider'
import { PcmPageCache } from './samples/PcmPageCache'

const pages = new PcmPageCache()
const sources = new Map<AudioSourceId, AudioSampleProvider>()
const queues = new Map<number, { queue: PreviewQueue; close: () => void }>()

self.onmessage = ({ data }: MessageEvent<PreviewWorkerCommand>) => {
  switch (data.type) {
    case 'register': {
      const id = data.descriptor.audioSourceId
      if (sources.has(id)) pages.clear()
      sources.set(id, new ContinuousPcmSampleProvider(data.descriptor, pages))
      break
    }
    case 'remove':
      if (sources.delete(data.sourceId)) pages.clear()
      break
    case 'attach': {
      const { config, audioPort, preparedPort } = data
      const queue = new PreviewQueue(
        config,
        audioPort,
        sources,
        preparedPort
          ? {
              readFrames: (startFrame, frameCount, signal) =>
                readPrepared(preparedPort, startFrame, frameCount, signal),
            }
          : undefined,
        (report) =>
          self.postMessage({
            ...report,
            generation: config.generation,
          } satisfies PreviewWorkerReport),
      )
      queues.set(config.generation, {
        queue,
        close: () => {
          queue.close()
          audioPort.close()
          preparedPort?.close()
        },
      })
      audioPort.onmessage = ({ data: message }) => queue.receive(message)
      queue.start()
      break
    }
    case 'prefill':
      queues.get(data.generation)?.queue.requestPrefill(data.requestId)
      break
    case 'retire':
      queues.get(data.generation)?.close()
      queues.delete(data.generation)
      break
  }
}

async function readPrepared(
  port: MessagePort,
  startFrame: number,
  frameCount: number,
  signal: AbortSignal,
): Promise<AudioSampleChunk> {
  signal.throwIfAborted()
  let abort = () => {}
  try {
    return await new Promise<AudioSampleChunk>((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      port.onmessage = ({ data }: MessageEvent<PreparedPcmReadResponse>) => {
        if (data.type !== 'samples') {
          reject(new Error('Prepared audio connection failed'))
          return
        }
        const chunk = data.chunk
        if (
          chunk.startFrame !== startFrame ||
          chunk.frameCount !== frameCount ||
          !chunk.channels.length ||
          chunk.channels.some(
            (channel) => !(channel instanceof Float32Array) || channel.length !== frameCount,
          )
        ) {
          reject(new Error('Invalid prepared audio samples'))
          return
        }
        resolve(chunk)
      }
      port.onmessageerror = () => reject(new Error('Invalid prepared audio response'))
      port.postMessage({ startFrame, frameCount })
    })
  } finally {
    signal.removeEventListener('abort', abort)
    port.onmessage = null
    port.onmessageerror = null
  }
}
