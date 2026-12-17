import { test, expect } from 'vitest'
import { cp, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, matchesGlob, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { resolveLocale } from '../../shared/i18n/resolveLocale'
import { planSpeechTasks } from '../../shared/SpeechTaskPlanner'
import { fingerprintAudioFile } from '../audio/import/audioFingerprint'
import { createStarterWorkspace } from './createStarterWorkspace'
import { ProjectWorkspace } from './ProjectWorkspace'

const recordings = resolve('src/assets/samples')
const roles = ['mix', 'A', 'B', 'C'] as const

async function stageSamples(root: string) {
  const config = createRequire(__filename)('../../../electron-builder.config.cjs')
  const resource = config.mac.extraResources.find((entry: { to: string }) => entry.to === 'samples')
  expect(resource.filter).toEqual(['*.flac'])
  const directory = join(root, 'Resources', resource.to)
  const files = (await readdir(resource.from)).filter((name) =>
    matchesGlob(name, resource.filter[0]),
  )
  for (const file of files) await cp(join(resource.from, file), join(directory, file))
  return directory
}

test('staged sample payload contains only the eight FLACs and is smaller than the original WAVs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'starter-test-'))
  try {
    const directory = await stageSamples(root)
    const files = await readdir(directory)
    const expected = ['english', 'mandarin'].flatMap((language) =>
      roles.map((role) => `${language}-conversation-${role}.flac`),
    )
    expect(files.sort()).toEqual(expected.sort())
    const sizes = await Promise.all(files.map((file) => stat(join(directory, file))))
    expect(sizes.reduce((total, file) => total + file.size, 0)).toBeLessThan(62_072_016)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// SHA-256 of the original complete WAVs, including headers, from 778a14e.
test.each([
  {
    language: 'english',
    hashes: {
      mix: 'a9beae390186148255ddd47f1e0191e65421a5bd959acb8a83f6984891c2d1e6',
      A: '5ae71ba8720134b8082bbfdc713e003a5074fb6ea1922386b072fd7a5762997b',
      B: 'df918bfaaf81aa16ba100bdf636aaa25bf3852ec56cdc68f5cb5bd5a066eeb22',
      C: 'fd24aa32c1d278058fc5be8ea56c1537aadd1e8067f34bcb675edeb191ad5bf2',
    },
    system: 'en-US',
    frames: 3847738,
    redact: [20.48, 21.78],
    replace: [27.48, 30.56],
  },
  {
    language: 'mandarin',
    hashes: {
      mix: '5e47e7072a6b1dd45436b3de85e69fdd3bd53644d865ca92bda522f9cabe2bda',
      A: 'c3731dfe0ebbed691df608dcd231da33e4ed8d1cad44d2efbd594f73fe029a67',
      B: '5f3527d29e8fa0251b011b34ddf326e21ab4f11f59407c438976be531e0f2231',
      C: 'e5a6de3ca1521c72f03a9dd4afaeec35c81b80cf13fc824e58abaf5d6341ad43',
    },
    system: 'zh-CN',
    frames: 3911220,
    redact: [16.3, 18.1],
    replace: [29.62, 31.78],
  },
])(
  'opens a portable $language sample from staged macOS resources',
  async ({ language, hashes, system, frames, redact, replace }) => {
    const root = await mkdtemp(join(tmpdir(), 'starter-test-'))
    try {
      const directory = await stageSamples(root)
      for (const file of await readdir(directory)) {
        if (!file.startsWith(`${language}-`)) await rm(join(directory, file))
      }
      const workspace = await createStarterWorkspace(root, 'sample', () => ({
        locale: resolveLocale('system', [system]),
        directory,
      }))
      expect(workspace.descriptor).toMatchObject({ kind: 'temporary', portable: true })
      await rm(directory, { recursive: true })
      const reopened = await ProjectWorkspace.open(workspace.root)
      const { tracks, audioSources, speechArtifacts } = reopened.project
      expect(audioSources).toHaveLength(4)
      const media = await readdir(join(workspace.root, 'media'), {
        recursive: true,
        withFileTypes: true,
      })
      expect(
        media
          .filter((entry) => entry.isFile())
          .map((entry) => entry.name)
          .sort(),
      ).toEqual(roles.map((role) => `${language}-conversation-${role}.wav`).sort())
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
      for (const [index, role] of roles.entries()) {
        const source = audioSources[index]
        const filename = `${language}-conversation-${role}.wav`
        expect(source.location).toEqual({ mode: 'copy', path: `media/${source.id}/${filename}` })
        const file = join(workspace.root, source.location.path)
        const wav = await readFile(file)
        expect(source.fingerprint.sha256).toBe(hashes[role])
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

test.each(['missing', 'corrupt', 'wrong-length'])(
  '%s FLAC removes partially decoded media',
  async (failure) => {
    const root = await mkdtemp(join(tmpdir(), 'starter-test-'))
    try {
      const directory = join(root, 'samples')
      await cp(
        join(recordings, 'english-conversation-mix.flac'),
        join(directory, 'english-conversation-mix.flac'),
      )
      const second = join(directory, 'english-conversation-A.flac')
      if (failure === 'corrupt') await writeFile(second, 'corrupt')
      if (failure === 'wrong-length')
        await cp(join(recordings, 'mandarin-conversation-A.flac'), second)
      await expect(
        createStarterWorkspace(root, 'sample', () => ({ directory, locale: 'en' })),
      ).rejects.toThrow(
        failure === 'wrong-length' ? 'Unexpected sample WAV length' : 'english-conversation-A.flac',
      )
      await rm(directory, { recursive: true })
      expect(await readdir(root)).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
)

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
