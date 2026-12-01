import { open, type FileHandle } from 'node:fs/promises'
import type { AudioSampleChunk, AudioSampleProvider } from '../../../shared/PlayerTypes'
import type { AudioSourceId } from '../../../shared/ProjectTypes'

export interface FilePcmDescriptor {
  path: string
  channels: number
  frameCount: number
  channelLayout?: string
}

export type RenderPcmResolver = (
  id: AudioSourceId,
  signal: AbortSignal,
) => Promise<FilePcmDescriptor>

/** Positional, interleaved Float32 reads on one immutable artifact owned by its caller. */
export class FilePcmSource implements AudioSampleProvider {
  readonly format = 'f32-planar'
  readonly sampleRate = 48_000
  readonly channels: number
  readonly frameCount: number
  readonly channelLayout: string | undefined

  static async open(id: AudioSourceId, descriptor: FilePcmDescriptor): Promise<FilePcmSource> {
    const file = await open(descriptor.path, 'r')
    return new FilePcmSource(id, descriptor, file)
  }

  private constructor(
    readonly audioSourceId: AudioSourceId,
    descriptor: FilePcmDescriptor,
    private readonly file: FileHandle,
  ) {
    this.channels = descriptor.channels
    this.frameCount = descriptor.frameCount
    this.channelLayout = descriptor.channelLayout
  }

  async readFrames(
    startFrame: number,
    count: number,
    signal: AbortSignal,
  ): Promise<AudioSampleChunk> {
    signal.throwIfAborted()
    const frameCount = Math.max(0, Math.min(count, this.frameCount - startFrame))
    const stride = this.channels * 4
    const bytes = Buffer.allocUnsafe(frameCount * stride)
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await this.file.read(
        bytes,
        offset,
        bytes.length - offset,
        startFrame * stride + offset,
      )
      signal.throwIfAborted()
      if (bytesRead === 0) throw new Error('Audio cache ended unexpectedly')
      offset += bytesRead
    }
    const channels = Array.from({ length: this.channels }, () => new Float32Array(frameCount))
    for (let i = 0; i < frameCount; i++)
      for (let channel = 0; channel < this.channels; channel++)
        channels[channel][i] = bytes.readFloatLE(i * stride + channel * 4)
    return { startFrame, frameCount, channels }
  }

  close(): Promise<void> {
    return this.file.close()
  }
}
