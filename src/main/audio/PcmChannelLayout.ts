import { execFile } from 'node:child_process'
import { getFfmpegPath } from '../runtime/AppRuntimeLocator'
import { runtimeEnvironment } from '../runtime/RuntimeEnvironment'

export interface ChannelLayout {
  channels: number
  name?: string
}

export type ChannelMapping = (samples: Float32Array[]) => Float32Array[]

const defaultNames = ['mono', 'stereo', '2.1', '4.0', '5.0', '5.1', '6.1', '7.1']
export const mono: ChannelLayout = { channels: 1, name: 'mono' }
export const stereo: ChannelLayout = { channels: 2, name: 'stereo' }

export function channelLayout(channels: number, name?: string): ChannelLayout {
  return { channels, name: name ?? defaultNames[channels - 1] }
}

export function inputLayoutArgs({ channels, name }: ChannelLayout): string[] {
  return ['-ac', String(channels), ...(name ? ['-channel_layout', name] : [])]
}

/** FFmpeg amix adopted its first input's layout, after explicit unity mono-to-stereo pan. */
export function mixInputLayout(
  layout: ChannelLayout,
  containsMultichannel: boolean,
): ChannelLayout {
  return containsMultichannel && layout.channels === 1 ? stereo : layout
}

const identity: ChannelMapping = (samples) => samples
const duplicateMono: ChannelMapping = ([samples]) => [samples, samples]

export class ChannelMappingBuilder {
  private readonly mappings = new Map<string, Promise<ChannelMapping>>()

  constructor(private readonly signal: AbortSignal) {}

  async between(from: ChannelLayout, to: ChannelLayout): Promise<ChannelMapping> {
    if (from.channels === to.channels && from.name === to.name) return identity
    const key = JSON.stringify([from, to])
    let mapping = this.mappings.get(key)
    if (!mapping) {
      mapping = deriveMapping(from, to, this.signal)
      this.mappings.set(key, mapping)
    }
    return mapping
  }

  async mix(from: ChannelLayout, to: ChannelLayout, containsMultichannel: boolean) {
    const pan = mixInputLayout(from, containsMultichannel)
    const map = await this.between(pan, to)
    return pan !== from ? (samples: Float32Array[]) => map(duplicateMono(samples)) : map
  }
}

/** Calibrate only the small channel matrix; FFmpeg never receives project samples here. */
async function deriveMapping(from: ChannelLayout, to: ChannelLayout, signal: AbortSignal) {
  const basis = Buffer.alloc(from.channels * from.channels * 4)
  for (let channel = 0; channel < from.channels; channel++)
    basis.writeFloatLE(1, (channel * from.channels + channel) * 4)
  const args = [
    '-v',
    'error',
    '-f',
    'f32le',
    '-ar',
    '48000',
    ...inputLayoutArgs(from),
    '-i',
    'pipe:0',
    ...inputLayoutArgs(to),
    '-c:a',
    'pcm_f32le',
    '-f',
    'f32le',
    'pipe:1',
  ]
  const matrix = await new Promise<Buffer>((resolve, reject) => {
    signal.throwIfAborted()
    const child = execFile(
      getFfmpegPath(),
      args,
      { encoding: 'buffer', maxBuffer: 32768, signal, env: runtimeEnvironment(process.env) },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    )
    child.stdin!.on('error', reject)
    child.stdin!.end(basis)
  })
  if (matrix.length !== from.channels * to.channels * 4)
    throw new Error('Invalid audio channel matrix')
  const coefficients = Array.from({ length: to.channels }, (_, output) =>
    Array.from({ length: from.channels }, (_, input) => ({
      input,
      scale: matrix.readFloatLE((input * to.channels + output) * 4),
    })).filter(({ scale }) => scale !== 0),
  )
  return (samples: Float32Array[]) =>
    coefficients.map((row) => {
      const result = new Float32Array(samples[0].length)
      for (const { input, scale } of row)
        for (let frame = 0; frame < result.length; frame++)
          result[frame] += samples[input][frame] * scale
      return result
    })
}
