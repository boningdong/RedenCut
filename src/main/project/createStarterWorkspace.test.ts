import { test, expect } from 'vitest'
import { cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { resolveLocale } from '../../shared/i18n/resolveLocale'
import { planSpeechTasks } from '../../shared/SpeechTaskPlanner'
import { fingerprintAudioFile } from '../audio/import/audioFingerprint'
import { createStarterWorkspace } from './createStarterWorkspace'
import { ProjectWorkspace } from './ProjectWorkspace'

const recordings = resolve('src/assets/samples')

test.each([
  {
    language: 'english',
    system: 'en-US',
    frames: 3847738,
    redact: [20.48, 21.78],
    replace: [27.48, 30.56],
  },
  {
    language: 'mandarin',
    system: 'zh-CN',
    frames: 3911220,
    redact: [16.3, 18.1],
    replace: [29.62, 31.78],
  },
])(
  'opens a portable $language sample from staged macOS resources',
  async ({ language, system, frames, redact, replace }) => {
    const root = await mkdtemp(join(tmpdir(), 'starter-test-'))
    try {
      const config = createRequire(__filename)('../../../electron-builder.config.cjs')
      const resource = config.mac.extraResources.find(
        (entry: { to: string }) => entry.to === 'samples',
      )
      expect(resource.filter).toEqual(['*.wav'])
      const directory = join(root, 'Resources', resource.to)
      await cp(resource.from, directory, { recursive: true })
      const workspace = await createStarterWorkspace(root, 'sample', () => ({
        locale: resolveLocale('system', [system]),
        directory,
      }))
      expect(workspace.descriptor).toMatchObject({ kind: 'temporary', portable: true })
      await rm(directory, { recursive: true })
      const reopened = await ProjectWorkspace.open(workspace.root)
      const { tracks, audioSources, speechArtifacts } = reopened.project
      expect(audioSources).toHaveLength(4)
      expect(tracks).toHaveLength(4)
      expect(speechArtifacts).toEqual([])
      const tasks = planSpeechTasks(
        audioSources.map(({ id }) => ({
          audioSourceId: id,
          text: reopened.speechArtifacts.some((artifact) => artifact.audioSourceId === id),
          speakers: false,
        })),
        { text: 'missing', speakers: 'skip' },
      )
      expect(tasks.text).toEqual(tracks.map((track) => track.clips[0].audioSourceId))
      const [mix, ...children] = tracks
      expect(mix.mixLink?.stemTrackIds).toEqual(children.map((track) => track.id))
      expect(mix.clips[0].redactions).toMatchObject([
        { sourceStart: redact[0], sourceEnd: redact[1] },
      ])
      expect(mix.clips[0].sourceOverrides).toMatchObject([
        { sourceStart: replace[0], sourceEnd: replace[1], stemTrackIds: [children[1].id] },
      ])
      for (const [index, role] of ['mix', 'A', 'B', 'C'].entries()) {
        const source = audioSources[index]
        const filename = `${language}-conversation-${role}.wav`
        expect(source.location).toEqual({ mode: 'copy', path: `media/${source.id}/${filename}` })
        const file = join(workspace.root, source.location.path)
        const wav = await readFile(file)
        expect(wav.equals(await readFile(join(recordings, filename)))).toBe(true)
        expect(source.fingerprint).toEqual(await fingerprintAudioFile(file))
        expect(wav.toString('ascii', 8, 16)).toBe('WAVEfmt ')
        expect(wav.readUInt16LE(20)).toBe(1)
        expect(wav.readUInt16LE(22)).toBe(1)
        expect(wav.readUInt32LE(24)).toBe(48000)
        expect(wav.readUInt16LE(34)).toBe(16)
        expect(wav.toString('ascii', 36, 40)).toBe('data')
        expect(wav.readUInt32LE(40)).toBe(frames * 2)
        expect(wav.length).toBe(44 + frames * 2)
        expect(source.metadata.durationSeconds).toBe(frames / 48000)
        expect(tracks[index].clips).toMatchObject([
          { audioSourceId: source.id, sourceStart: 0, sourceEnd: frames / 48000, outputStart: 0 },
        ])
      }
      await reopened.close()
      await workspace.close()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
)

test('failed sample preparation removes partially copied media', async () => {
  const root = await mkdtemp(join(tmpdir(), 'starter-test-'))
  try {
    const directory = join(root, 'samples')
    await cp(
      join(recordings, 'english-conversation-mix.wav'),
      join(directory, 'english-conversation-mix.wav'),
    )
    await expect(
      createStarterWorkspace(root, 'sample', () => ({ directory, locale: 'en' })),
    ).rejects.toMatchObject({ code: 'ENOENT' })
    await rm(directory, { recursive: true })
    expect(await readdir(root)).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('empty starter has no media and separate temporary ownership', async () => {
  const root = await mkdtemp(join(tmpdir(), 'starter-test-'))
  try {
    const workspace = await createStarterWorkspace(root, 'empty')
    expect(workspace.project.tracks).toEqual([])
    expect(workspace.project.audioSources).toEqual([])
    expect(workspace.descriptor.kind).toBe('temporary')
    await workspace.close()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
