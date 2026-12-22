import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SpeechArtifactStore } from '../../src/main/speech/SpeechArtifactStore'
import { ProjectFileSchema } from '../../src/shared/ProjectTypes'
import { SpeechArtifactSchema } from '../../src/shared/speechArtifact.schema'
import { writeMedia } from './EpisodeMedia'
import { episodeSchedule, rate, type Schedule } from './EpisodeSchedule'

const createdAt = '2026-12-21T00:00:00.000Z'
type Variant = 'ordinary' | 'source' | 'equivalent'

function uuid(index: number) {
  return `43000000-0000-4000-8000-${String(index).padStart(12, '0')}`
}

async function writeTranscript(
  root: string,
  source: ReturnType<typeof writeMedia>,
  schedule: Schedule,
  baked: boolean,
) {
  const common = {
    analysisRevisionId: uuid(2),
    audioSourceId: source.id,
    sourceFingerprint: source.fingerprint,
  }
  const provenance = {
    engineId: 'synthetic',
    engineVersion: '1',
    modelId: 'episode',
    configHash: source.fingerprint.sha256,
    artifactSchemaVersion: 1,
    createdAt,
  }
  const words = ['Today', 'we', 'discuss', 'audio']
  const units = schedule.blocks.flatMap((block) =>
    words.map((text, i) => {
      const index = block.index * words.length + i
      const start =
        (baked ? block.bakedFrame : block.sourceFrame) / rate + [0, 0.25, 0.875, 1.25][i]
      const id = uuid(10 + 2 * index)
      return {
        text: { id, text, kind: 'speech' },
        timing: {
          id: uuid(11 + 2 * index),
          transcriptUnitIds: [id],
          audioSourceId: source.id,
          sourceStart: start,
          sourceEnd: start + 0.1875,
          granularity: 'word',
          timingOrigin: 'aligned',
        },
      }
    }),
  )
  const store = new SpeechArtifactStore(root)
  const prepared = store.prepare(
    SpeechArtifactSchema.parse({
      ...common,
      schemaVersion: 2,
      diarizationStatus: 'skipped-disabled',
      speakers: [],
      transcript: {
        ...common,
        id: uuid(3),
        revision: 1,
        units: units.map((u) => u.text),
        mode: 'best-effort-verbatim',
        provenance,
      },
      alignment: {
        ...common,
        id: uuid(4),
        transcriptArtifactId: uuid(3),
        transcriptRevision: 1,
        acousticEditUnits: units.map((u) => u.timing),
        validation: { version: 1, method: 'audio-evidence' },
        provenance,
      },
    }),
  )
  return store.publish(await store.stage(prepared))
}

function tracks(schedule: Schedule, audioSourceId: string, variant: Variant) {
  const baked = variant === 'equivalent'
  const byClip = new Map<string, { id: string; sourceStart: number; sourceEnd: number }[]>()
  for (const { index, clipIds, redaction } of schedule.blocks) {
    if (variant === 'ordinary' && !redaction.ordinary) continue
    const frame = baked ? redaction.bakedFrame : redaction.sourceFrame
    for (const id of clipIds) {
      const ranges = byClip.get(id) ?? []
      ranges.push({
        id: `${id}-cut-${index}`,
        sourceStart: frame / rate,
        sourceEnd: (frame + redaction.frames) / rate,
      })
      byClip.set(id, ranges)
    }
  }
  const clip = (id: string, trackId: string, start: number, end: number) => ({
    id,
    trackId,
    audioSourceId,
    sourceStart: start / rate,
    sourceEnd: end / rate,
    outputStart: start / rate,
    redactions: byClip.get(id) ?? [],
  })
  return [
    {
      id: 'host',
      name: 'Host',
      color: '#ce7daa',
      clips: [clip('host-long', 'host', 0, baked ? schedule.bakedFrames : schedule.sourceFrames)],
    },
    {
      id: 'guest',
      name: 'Guest',
      color: '#68b8ba',
      clips: schedule.guestClips.map((c) =>
        clip(
          c.id,
          'guest',
          baked ? c.bakedStartFrame : c.sourceStartFrame,
          baked ? c.bakedEndFrame : c.sourceEndFrame,
        ),
      ),
    },
  ]
}

async function saveJson(root: string, name: string, value: unknown) {
  const bytes = `${JSON.stringify(value, null, 2)}\n`
  await writeFile(join(root, name), bytes, { flag: 'wx' })
  return createHash('sha256').update(bytes).digest('hex')
}

async function writeProject(destination: string, schedule: Schedule, variant: Variant) {
  const root = join(destination, `${variant}.redencut`)
  const baked = variant === 'equivalent'
  const source = writeMedia(root, schedule, baked)
  const speech = await writeTranscript(root, source, schedule, baked)
  const project = ProjectFileSchema.parse({
    version: 7,
    createdAt,
    audioSettings: { processingSampleRate: rate },
    audioSources: [source],
    speechArtifacts: [speech],
    tracks: tracks(schedule, source.id, variant),
  })
  const clips = project.tracks.flatMap((track) => track.clips)
  return {
    variant,
    projectSha256: await saveJson(root, 'project.json', project),
    mediaSha256: source.fingerprint.sha256,
    transcriptSha256: speech.artifactSha256,
    tracks: project.tracks.length,
    clips: clips.length,
    words: speech.summary.transcriptUnitCount,
    redactions: clips.reduce((sum, c) => sum + (c.redactions?.length ?? 0), 0),
    bakedSilences: baked ? schedule.blocks.length : 0,
    nativeDelays: 0,
    durationSeconds: source.metadata.durationSeconds,
  }
}

export async function generateEpisode(destination: string, schedule = episodeSchedule()) {
  await mkdir(destination)
  const scheduleSha256 = await saveJson(destination, 'schedule.json', schedule)
  const projects = []
  for (const variant of ['ordinary', 'source', 'equivalent'] as const) {
    projects.push(await writeProject(destination, schedule, variant))
  }
  const manifest = { scheduleSha256, projects }
  await saveJson(destination, 'manifest.json', manifest)
  return manifest
}
