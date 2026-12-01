import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { AudioRenderPlan, TrackRenderPlan } from '../../shared/audio/AudioRenderPlan'
import { buildAudioRenderPlan } from '../../shared/audio/AudioRenderPlanBuilder'
import type { AudioSourceId } from '../../shared/ProjectTypes'
import { getFfmpegPath } from '../runtime/AppRuntimeLocator'
import { FilePcmSource } from './cache/FilePcmSource'
import { compileFfmpegPlan } from './export/FfmpegPlanCompiler'
import { createPcmRenderStream } from './PcmRenderStream'
import { decodePcmFixture } from './PcmTestFixture'

it('matches the legacy order-sensitive stereo and surround layout and samples', async () => {
  const root = mkdtempSync(join(tmpdir(), 'redencut-channel-layout-'))
  const sources = new Map<AudioSourceId, FilePcmSource>()
  const sourceIndexes = new Map<AudioSourceId, number>()
  const nativeChannels = new Map<AudioSourceId, number>()
  const tracks: TrackRenderPlan[] = []
  const args: string[] = []
  const frames = 12_000
  try {
    for (const [index, count] of [2, 6].entries()) {
      const id = `00000000-0000-4000-8000-00000000000${index + 1}` as AudioSourceId
      const path = join(root, `track${index}.wav`)
      const channelLayout = index === 0 ? 'stereo' : '5.1(side)'
      const signals = Array.from(
        { length: count },
        (_, channel) => `0.05*sin(2*PI*${150 + index * 100 + channel * 17}*t)`,
      ).join('|')
      execFileSync(getFfmpegPath(), [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        `aevalsrc=${signals}:s=48000:d=0.25:c=${channelLayout}`,
        '-c:a',
        'pcm_f32le',
        path,
      ])
      const descriptor = decodePcmFixture(path, count)
      sources.set(id, await FilePcmSource.open(id, { ...descriptor, channelLayout }))
      nativeChannels.set(id, count)
      sourceIndexes.set(id, index)
      args.push('-i', path)
      tracks.push({
        trackId: `track${index}`,
        volume: index === 0 ? 0.5 : 0.7,
        contributions: [
          {
            clipId: `clip${index}`,
            source: { audioSourceId: id, sourceStartFrame: 0, frameCount: frames },
            outputStartFrame: 0,
            gain: 0.8,
            envelope: { kind: 'constant' },
          },
        ],
      })
    }
    const signal = new AbortController().signal
    for (const reverse of [false, true]) {
      const plan: AudioRenderPlan = {
        ...buildAudioRenderPlan([]),
        durationFrames: frames,
        tracks: reverse ? [...tracks].reverse() : tracks,
      }
      const legacy = execFileSync(getFfmpegPath(), [
        '-v',
        'error',
        ...args,
        '-filter_complex',
        compileFfmpegPlan(plan, sourceIndexes, nativeChannels),
        '-map',
        '[export]',
        '-c:a',
        'pcm_f32le',
        '-f',
        'f32le',
        'pipe:1',
      ])
      const { layout, blocks } = await createPcmRenderStream(plan, sources, 'export', signal)
      const chunks: Buffer[] = []
      for await (const block of blocks(signal)) chunks.push(block)
      const actual = Buffer.concat(chunks)
      expect(layout.name).toBe(reverse ? '5.1(side)' : 'stereo')
      expect(actual.length).toBe(frames * (reverse ? 6 : 2) * 4)
      expect(actual.length).toBe(legacy.length)
      let maximumError = 0
      for (let offset = 0; offset < actual.length; offset += 4)
        maximumError = Math.max(
          maximumError,
          Math.abs(actual.readFloatLE(offset) - legacy.readFloatLE(offset)),
        )
      expect(maximumError).toBeLessThan(1e-6)
    }
  } finally {
    await Promise.all([...sources.values()].map((source) => source.close()))
    rmSync(root, { recursive: true, force: true })
  }
})
