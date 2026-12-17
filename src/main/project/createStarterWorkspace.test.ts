import { test, expect } from 'vitest'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStarterWorkspace } from './createStarterWorkspace'
import { roles, stageSamples } from './StarterSampleFixture'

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
