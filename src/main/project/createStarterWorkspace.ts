import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { DEFAULT_CROSSFADE_SETTINGS } from '../../shared/audio/CrossfadeTypes'
import type { Locale } from '../../shared/i18n/locale.types'
import { AudioSourceSchema, ProjectFileSchema, type AudioSource } from '../../shared/ProjectTypes'
import { TRACK_COLORS } from '../../shared/trackColors'
import { fingerprintAudioFile } from '../audio/import/audioFingerprint'
import { getFfmpegPath } from '../runtime/AppRuntimeLocator'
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
const execFileAsync = promisify(execFile)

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
    const audioSources: AudioSource[] = []
    for (const recording of recordings) {
      const name = `${conversation.language}-conversation-${recording}`
      audioSources.push(await decodeRecording(workspace.root, directory, name, conversation.frames))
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
          sourceEnd: audioSources[index].metadata.durationSeconds,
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

async function decodeRecording(root: string, directory: string, name: string, frames: number) {
  const id = randomUUID()
  const filename = `${name}.wav`
  const path = `media/${id}/${filename}`
  const destination = join(root, path)
  await mkdir(join(root, 'media', id), { recursive: true })
  await execFileAsync(getFfmpegPath(), [
    '-nostdin',
    '-v',
    'error',
    '-xerror',
    '-i',
    join(directory, `${name}.flac`),
    '-map',
    '0:a:0',
    '-map_metadata',
    '-1',
    '-c:a',
    'pcm_s16le',
    '-bitexact',
    destination,
  ])
  const fingerprint = await fingerprintAudioFile(destination)
  // A truncated FLAC can end at a complete frame. Bitexact mono PCM16 has a 44-byte WAV header.
  if (fingerprint.byteLength !== 44 + frames * 2) throw new Error('Unexpected sample WAV length')
  return AudioSourceSchema.parse({
    id,
    displayName: filename,
    location: { mode: 'copy', path },
    fingerprint,
    metadata: {
      durationSeconds: frames / sampleRate,
      sampleRate,
      channels: 1,
      codec: 'pcm_s16le',
      bitrateKbps: 768,
    },
  })
}
