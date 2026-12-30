import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { audioInputs, buildWindowsAudio } from './BuildWindowsAudio.mjs'
import { readRuntimeLock } from './RuntimeLock.mjs'
import { requireSupportedBuildTarget } from './RuntimeBuildPlan.mjs'

test('Windows audio uses shared source pins and only its own build tools', async () => {
  const windows = await readRuntimeLock({ platform: 'win32' })
  const darwin = await readRuntimeLock({ platform: 'darwin' })
  const inputs = audioInputs(windows)
  assert.deepEqual(inputs.ffmpeg, darwin.sources.ffmpeg)
  assert.deepEqual(inputs.lame, darwin.sources.lame)
  assert.deepEqual(Object.keys(inputs).sort(), [
    'diffutils',
    'ffmpeg',
    'lame',
    'llvmMingw',
    'make',
    'msys',
  ])
  assert.equal(darwin.buildTools.msys, undefined)
  assert.throws(() => audioInputs(darwin), /Missing Windows audio pin: msys/)
  windows.buildTools.make.sha256 = 'invalid'
  assert.throws(() => audioInputs(windows), /Missing Windows audio pin: make/)
})

test('a component cannot certify full setup', () => {
  assert.throws(() => requireSupportedBuildTarget('win32', 'x64'), /has not been certified/)
})

test('unsupported hosts reject the audio component before downloading', async (t) => {
  if (process.platform === 'win32' && process.arch === 'x64') return t.skip('supported host')
  const root = await mkdtemp(join(tmpdir(), 'windows-audio-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await assert.rejects(buildWindowsAudio(root), /requires win32-x64/)
  assert.deepEqual(await readdir(root), [])
})

test('Windows rejects a corrupt archive before staging and leaves installed files alone', async (t) => {
  if (process.platform !== 'win32' || process.arch !== 'x64') return t.skip('Windows x64 only')
  const root = await mkdtemp(join(tmpdir(), 'windows-audio-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const runtime = join(root, '.runtime')
  const cache = join(runtime, 'build-cache', 'downloads')
  const installed = join(runtime, 'win32-x64')
  await mkdir(cache, { recursive: true })
  await mkdir(installed)
  await writeFile(join(installed, 'manifest.json'), 'installed')
  const { ffmpeg } = audioInputs(await readRuntimeLock())
  await writeFile(join(cache, ffmpeg.archive), 'corrupt')
  await assert.rejects(buildWindowsAudio(root), /Cached source hash mismatch for ffmpeg/)
  assert.deepEqual((await readdir(runtime)).sort(), ['build-cache', 'win32-x64'])
  assert.equal(await readFile(join(installed, 'manifest.json'), 'utf8'), 'installed')
})
