import type { AudioRenderPlan, TrackRenderPlan } from '../../shared/audio/AudioRenderPlan'
import { renderTrackBlock } from '../../shared/audio/TrackBlockRenderer'
import type { AudioSampleProvider } from '../../shared/PlayerTypes'
import type { AudioSourceId } from '../../shared/ProjectTypes'
import { trackGain } from '../../shared/TrackEffects'
import { FilePcmSource, type RenderPcmResolver } from './cache/FilePcmSource'
import {
  ChannelMappingBuilder,
  channelLayout,
  mixInputLayout,
  mono,
  stereo,
  type ChannelLayout,
} from './PcmChannelLayout'

const BLOCK_FRAMES = 4096

export async function withRenderSources<T>(
  plan: AudioRenderPlan,
  resolvePcm: RenderPcmResolver,
  signal: AbortSignal,
  consume: (sources: ReadonlyMap<AudioSourceId, FilePcmSource>) => Promise<T>,
): Promise<T> {
  const sources = new Map<AudioSourceId, FilePcmSource>()
  try {
    for (const { contributions } of plan.tracks) {
      for (const { source } of contributions) {
        if (sources.has(source.audioSourceId)) continue
        signal.throwIfAborted()
        const descriptor = await resolvePcm(source.audioSourceId, signal)
        signal.throwIfAborted()
        sources.set(
          source.audioSourceId,
          await FilePcmSource.open(source.audioSourceId, descriptor),
        )
      }
    }
    signal.throwIfAborted()
    return await consume(sources)
  } finally {
    await Promise.all([...sources.values()].map((source) => source.close()))
  }
}

/** Keep the first-input channel selection and mono pan used by the previous encoder graph. */
export async function createPcmRenderStream(
  plan: AudioRenderPlan,
  sources: ReadonlyMap<AudioSourceId, FilePcmSource>,
  purpose: 'export' | 'prepare',
  signal: AbortSignal,
  prepared = new Map<string, FilePcmSource>(),
) {
  const mappings = new ChannelMappingBuilder(signal)
  const preparedExport = purpose === 'export' && prepared.size > 0
  const dryLayouts = plan.tracks.map((track) => layoutForTrack(track, sources))
  const trackLayouts = plan.tracks.map((track, index) => {
    const effect = prepared.get(track.trackId)
    if (effect) return channelLayout(effect.channels, effect.channelLayout)
    const dry = dryLayouts[index]
    return preparedExport ? channelLayout(dry.maximumChannels) : dry.layout
  })
  const mixedLayouts = trackLayouts.filter(
    (_, index) => preparedExport || plan.tracks[index].contributions.length > 0,
  )
  const masterMultichannel = mixedLayouts.some(({ channels }) => channels > 1)
  const master = mixedLayouts.length
    ? mixInputLayout(mixedLayouts[0], masterMultichannel)
    : purpose === 'prepare'
      ? mono
      : stereo
  const output =
    purpose === 'prepare'
      ? channelLayout(Math.max(1, ...dryLayouts.map((track) => track.maximumChannels)))
      : master
  const toOutput = await mappings.between(master, output)
  const tracks = await Promise.all(
    plan.tracks.map(async (track, index) => {
      const effect = prepared.get(track.trackId)
      if (!effect && !track.contributions.length) return null
      const dry = dryLayouts[index]
      const layout = trackLayouts[index]
      const gain = purpose === 'export' ? track.volume * trackGain(track) : 1
      const toMaster = await mappings.mix(layout, master, masterMultichannel)
      if (effect) {
        return {
          gain,
          toMaster,
          read: async (start: number, count: number, readSignal: AbortSignal) =>
            (await effect.readFrames(start, count, readSignal)).channels,
        }
      }
      const providers = new Map<AudioSourceId, AudioSampleProvider>()
      for (const [id, source] of dry.inputs) {
        const map = await mappings.mix(
          channelLayout(source.channels, source.channelLayout),
          dry.layout,
          dry.maximumChannels > 1,
        )
        providers.set(id, {
          audioSourceId: id,
          channels: dry.layout.channels,
          frameCount: source.frameCount,
          sampleRate: source.sampleRate,
          format: source.format,
          async readFrames(start, count, readSignal) {
            const chunk = await source.readFrames(start, count, readSignal)
            return { ...chunk, channels: map(chunk.channels) }
          },
        })
      }
      const toTrackLayout = await mappings.between(dry.layout, layout)
      return {
        gain,
        toMaster,
        read: async (start: number, count: number, readSignal: AbortSignal) =>
          toTrackLayout(
            await renderTrackBlock(track, start, count, providers, readSignal, dry.layout.channels),
          ),
      }
    }),
  )
  const active = tracks.filter((track) => track !== null)

  async function* blocks(
    feedSignal: AbortSignal,
    endFrame = plan.durationFrames,
  ): AsyncGenerator<Buffer> {
    for (let start = 0; start < endFrame; start += BLOCK_FRAMES) {
      feedSignal.throwIfAborted()
      const count = Math.min(BLOCK_FRAMES, endFrame - start)
      const mixed = Array.from({ length: master.channels }, () => new Float32Array(count))
      for (const { gain, read, toMaster } of active) {
        const block = toMaster(await read(start, count, feedSignal))
        feedSignal.throwIfAborted()
        for (let channel = 0; channel < master.channels; channel++) {
          const samples = block[channel]
          for (let offset = 0; offset < count; offset++)
            mixed[channel][offset] += samples[offset] * gain
        }
      }
      const mapped = toOutput(mixed)
      const { channels } = output
      const data = Buffer.allocUnsafe(count * channels * 4)
      for (let channel = 0; channel < channels; channel++)
        for (let offset = 0; offset < count; offset++)
          data.writeFloatLE(mapped[channel][offset], (offset * channels + channel) * 4)
      yield data
    }
  }
  return { layout: output, blocks }
}

function layoutForTrack(
  track: TrackRenderPlan,
  sources: ReadonlyMap<AudioSourceId, FilePcmSource>,
) {
  const inputs = new Map<AudioSourceId, FilePcmSource>()
  for (const contribution of track.contributions) {
    const id = contribution.source.audioSourceId
    const provider = sources.get(id)
    if (!provider) throw new Error(`Missing PCM provider for ${id}`)
    inputs.set(id, provider)
  }
  const first = inputs.values().next().value
  const maximumChannels = Math.max(1, ...[...inputs.values()].map((source) => source.channels))
  const layout: ChannelLayout = first
    ? mixInputLayout(channelLayout(first.channels, first.channelLayout), maximumChannels > 1)
    : mono
  return { layout, maximumChannels, inputs }
}
