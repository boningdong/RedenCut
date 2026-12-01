import type { AudioSourceCacheDescriptor } from '@shared/import.types'
import type { AudioSampleChunk, AudioSampleProvider } from '@shared/PlayerTypes'
import type { WorkspaceToken } from '@shared/session.types'
import { PCM_PAGE_BYTES, PcmPageCache } from './PcmPageCache'

export class ContinuousPcmSampleProvider implements AudioSampleProvider {
  readonly format = 'f32-planar' as const
  readonly audioSourceId
  readonly sampleRate
  readonly channels
  readonly frameCount

  constructor(
    readonly descriptor: Pick<
      AudioSourceCacheDescriptor,
      'audioSourceId' | 'sampleRate' | 'channels' | 'frameCount'
    > & { workspaceToken?: WorkspaceToken },
    private readonly pages = new PcmPageCache(),
  ) {
    this.audioSourceId = descriptor.audioSourceId
    this.sampleRate = descriptor.sampleRate
    this.channels = descriptor.channels
    this.frameCount = descriptor.frameCount
  }

  async readFrames(
    startFrame: number,
    requestedFrameCount: number,
    signal: AbortSignal,
  ): Promise<AudioSampleChunk> {
    if (signal.aborted) throw new DOMException('PCM request aborted', 'AbortError')
    const start = Math.max(0, Math.min(this.frameCount, Math.floor(startFrame)))
    const frameCount = Math.max(
      0,
      Math.min(this.frameCount - start, Math.floor(requestedFrameCount)),
    )
    if (frameCount === 0) return { startFrame: start, frameCount: 0, channels: [] }

    const bytesPerFrame = this.channels * 4
    const framesPerPage = Math.max(1, Math.floor(PCM_PAGE_BYTES / bytesPerFrame))
    const output = Array.from({ length: this.channels }, () => new Float32Array(frameCount))
    for (let frame = start; frame < start + frameCount;) {
      const first = Math.floor(frame / framesPerPage) * framesPerPage
      const end = Math.min(first + framesPerPage, this.frameCount)
      const page = await this.pages.read(
        `${this.audioSourceId}:${first}`,
        (pageSignal) =>
          this.fetchPage(first * bytesPerFrame, (end - first) * bytesPerFrame, pageSignal),
        signal,
      )
      signal.throwIfAborted()
      const view = new DataView(page.buffer, page.byteOffset, page.byteLength)
      for (; frame < Math.min(end, start + frameCount); frame++) {
        for (let channel = 0; channel < this.channels; channel++) {
          output[channel][frame - start] = view.getFloat32(
            (frame - first) * bytesPerFrame + channel * 4,
            true,
          )
        }
      }
    }
    return { startFrame: start, frameCount, channels: output }
  }

  private async fetchPage(startByte: number, byteLength: number, signal: AbortSignal) {
    const url = new URL(`redencut://cache/${this.audioSourceId}/pcm`)
    if (this.descriptor.workspaceToken)
      url.searchParams.set('workspaceToken', this.descriptor.workspaceToken)
    const response = await fetch(url.toString(), {
      headers: { Range: `bytes=${startByte}-${startByte + byteLength - 1}` },
      signal,
    })
    if (response.status !== 206) throw new Error('PCM resource did not return a bounded byte range')
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength !== byteLength)
      throw new Error('PCM resource returned an incomplete frame range')

    return bytes
  }
}
