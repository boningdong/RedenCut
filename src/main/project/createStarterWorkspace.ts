import { randomUUID } from 'node:crypto'
import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_CROSSFADE_SETTINGS } from '../../shared/audio/CrossfadeTypes'
import type { Locale } from '../../shared/i18n/locale.types'
import { AudioSourceSchema, ProjectFileSchema, type AudioSource } from '../../shared/ProjectTypes'
import { TRACK_COLORS } from '../../shared/trackColors'
import { fingerprintAudioFile } from '../audio/import/audioFingerprint'
import { ProjectWorkspace } from './ProjectWorkspace'

export interface SampleAssets {
  locale: Locale
  directory: string
}

const conversations = {
  en: {
    language: 'english',
    frames: 3_847_738,
    redact: { sourceStart: 20.48, sourceEnd: 21.78 },
    replace: { sourceStart: 27.48, sourceEnd: 30.56 },
  },
  'zh-CN': {
    language: 'mandarin',
    frames: 3_911_220,
    redact: { sourceStart: 16.3, sourceEnd: 18.1 },
    replace: { sourceStart: 29.62, sourceEnd: 31.78 },
  },
}
const sampleRate = 48_000
const speakers = ['A', 'B', 'C']
const recordings = ['mix', ...speakers]

export async function createStarterWorkspace(
  parent: string,
  kind: 'sample' | 'empty',
  sampleAssets?: () => SampleAssets,
): Promise<ProjectWorkspace> {
  const workspace = await ProjectWorkspace.initialize(parent)
  if (kind === 'empty') return workspace
  try {
    if (!sampleAssets) throw new Error('Missing sample asset configuration')
    const { directory, locale } = sampleAssets()
    const conversation = conversations[locale]
    const duration = conversation.frames / sampleRate
    const audioSources: AudioSource[] = []
    for (const recording of recordings) {
      const filename = `${conversation.language}-conversation-${recording}.wav`
      audioSources.push(await copyRecording(workspace.root, directory, filename, duration))
    }
    const tracks = recordings.map((id, index) => ({
      id,
      name: id === 'mix' ? 'Mix' : id,
      color: TRACK_COLORS[index],
      mixLink: id === 'mix' ? { stemTrackIds: speakers } : undefined,
      clips: [
        {
          id: randomUUID(),
          trackId: id,
          audioSourceId: audioSources[index].id,
          sourceStart: 0,
          sourceEnd: duration,
          outputStart: 0,
          ...(id === 'mix' && {
            redactions: [
              { id: randomUUID(), ...conversation.redact, crossfade: DEFAULT_CROSSFADE_SETTINGS },
            ],
            sourceOverrides: [{ id: randomUUID(), ...conversation.replace, stemTrackIds: ['B'] }],
          }),
        },
      ],
    }))
    await workspace.save(ProjectFileSchema.parse({ ...workspace.project, audioSources, tracks }))
    return workspace
  } catch (error) {
    await workspace.close()
    throw error
  }
}

async function copyRecording(
  root: string,
  directory: string,
  filename: string,
  durationSeconds: number,
) {
  const id = randomUUID()
  const path = `media/${id}/${filename}`
  const destination = join(root, path)
  await mkdir(join(root, 'media', id), { recursive: true })
  await copyFile(join(directory, filename), destination)
  return AudioSourceSchema.parse({
    id,
    displayName: filename,
    location: { mode: 'copy', path },
    fingerprint: await fingerprintAudioFile(destination),
    metadata: { durationSeconds, sampleRate, channels: 1, codec: 'pcm_s16le', bitrateKbps: 768 },
  })
}
