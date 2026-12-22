import type { Track } from '@shared/ProjectTypes'
import type { RendererAudioSource, WorkspaceToken } from '@shared/session.types'
import { detectPauses } from './PauseDetection'
import { ContinuousPcmSampleProvider } from './samples/ContinuousPcmSampleProvider'

self.onmessage = async ({
  data,
}: MessageEvent<{
  tracks: Track[]
  sources: RendererAudioSource[]
  workspaceToken: WorkspaceToken
}>) => {
  try {
    const providers = new Map(
      data.sources.map((source) => [
        source.id,
        new ContinuousPcmSampleProvider({ ...source.cache, workspaceToken: data.workspaceToken }),
      ]),
    )
    const result = await detectPauses(data.tracks, providers, new AbortController().signal)
    self.postMessage(result, { transfer: [result.peaks.buffer] })
  } catch {
    self.postMessage(null)
  }
}
