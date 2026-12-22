import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { generateEpisode } from '../episode/EpisodeFixture'
import { episodeSchedule, rate } from '../episode/EpisodeSchedule'
import { ProjectFileSchema } from '../../src/shared/ProjectTypes'
import { redactionSkipRanges } from '../../src/shared/RedactionTimeline'
import { SpeechArtifactStore } from '../../src/main/speech/SpeechArtifactStore'

it('covers an hour with narrow and wide edits on both tracks', () => {
  const schedule = episodeSchedule()
  expect(schedule.sourceFrames).toBe(64 * 60 * rate)
  expect(schedule.bakedFrames).toBe(68 * 60 * rate)
  expect(schedule.blocks).toHaveLength(1920)
  expect(schedule.guestClips).toHaveLength(320)
  expect(new Set(schedule.blocks.map((b) => b.delay.frames))).toEqual(new Set([1500, 24000]))
  expect(new Set(schedule.blocks.map((b) => b.redaction.frames))).toEqual(new Set([750, 12000]))
})

it('reproduces source samples, transcript timing, clip gaps and contracted boundaries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'episode-'))
  try {
    const schedule = episodeSchedule(2)
    const first = join(root, 'first')
    const manifest = await generateEpisode(first, schedule)
    expect(await generateEpisode(join(root, 'second'), schedule)).toEqual(manifest)
    await expect(generateEpisode(first, schedule)).rejects.toMatchObject({ code: 'EEXIST' })
    const load = async (variant: string) => {
      const dir = join(first, `${variant}.redencut`)
      const project = ProjectFileSchema.parse(
        JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')),
      )
      const speech = await new SpeechArtifactStore(dir).load(project.speechArtifacts[0])
      const media = await readFile(join(dir, project.audioSources[0].location.path))
      const skips = redactionSkipRanges(project.tracks)
      return { project, speech, pcm: media.subarray(44), skips }
    }
    const ordinary = await load('ordinary')
    const source = await load('source')
    const baked = await load('equivalent')
    expect(ordinary.pcm.equals(source.pcm)).toBe(true)
    expect(ordinary.skips).toHaveLength(1)
    expect(baked.skips).toHaveLength(schedule.blocks.length)
    const [left, right] = baked.project.tracks[1].clips
    expect(right.outputStart - left.outputStart - (left.sourceEnd - left.sourceStart)).toBe(0.125)
    let cursor = 0
    let removed = 0
    const samples: Buffer[] = []
    for (const { index, delay, clipIds } of schedule.blocks) {
      expect(
        source.project.tracks
          .flatMap((t) => t.clips)
          .filter(
            (c) =>
              c.sourceStart * rate < delay.sourceFrame && c.sourceEnd * rate > delay.sourceFrame,
          )
          .map((c) => c.id),
      ).toEqual(clipIds)
      samples.push(
        source.pcm.subarray(cursor, delay.sourceFrame * 2),
        Buffer.alloc(delay.frames * 2),
      )
      cursor = delay.sourceFrame * 2
      const skip = baked.skips[index]
      removed += (skip.end - skip.start) * rate
      expect(delay.exportFrame).toBe(delay.bakedFrame - removed)
      expect(baked.speech.alignment.acousticEditUnits[index * 4].sourceStart * rate).toBe(
        delay.bakedFrame - 1.5 * rate,
      )
    }
    samples.push(source.pcm.subarray(cursor))
    expect(Buffer.concat(samples).equals(baked.pcm)).toBe(true)
    expect(baked.pcm.length / 2 - removed).toBe(schedule.denseExportFrames)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
