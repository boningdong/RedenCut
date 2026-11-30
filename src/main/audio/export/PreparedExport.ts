import type { AudioRenderPlan } from '../../../shared/audio/AudioRenderPlan'
import type { AudioSource, AudioSourceId } from '../../../shared/ProjectTypes'
import { FilePcmSource, type RenderPcmResolver } from '../cache/FilePcmSource'
import { PreparedTrackService } from '../effects/PreparedTrackService'

/** Keep prepared audio as per-track PCM; dry tracks go straight to the mix. */
export async function prepareAutoLevelExport(
  plan: AudioRenderPlan,
  sources: AudioSource[],
  resolvePcm: RenderPcmResolver,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const tracks = plan.tracks.filter((track) => track.normalize)
  const readers = new Map<string, FilePcmSource>()
  if (tracks.length === 0) return { readers, dispose: async () => {} }
  const service = new PreparedTrackService()
  let disposed: Promise<void> | undefined
  let cleanup: Promise<void> | undefined
  const disposeService = () => (disposed ??= service.dispose())
  const abort = () => {
    void disposeService().catch(() => {})
  }
  const closeReaders = async () => {
    signal.removeEventListener('abort', abort)
    try {
      await Promise.all([...readers.values()].map((reader) => reader.close()))
    } finally {
      await disposeService()
    }
  }
  const dispose = () => (cleanup ??= closeReaders())

  signal.addEventListener('abort', abort, { once: true })
  try {
    for (const track of tracks) {
      signal.throwIfAborted()
      const descriptor = await service.prepare(
        { ...plan, tracks: [track] },
        'edited',
        sources,
        resolvePcm,
      )
      signal.throwIfAborted()
      const reader = await FilePcmSource.open(track.trackId as AudioSourceId, {
        path: service.preparedPath(descriptor.handle),
        ...descriptor,
      })
      readers.set(track.trackId, reader)
    }
    signal.throwIfAborted()
    signal.removeEventListener('abort', abort)
    return { readers, dispose }
  } catch (error) {
    await dispose()
    throw error
  }
}
