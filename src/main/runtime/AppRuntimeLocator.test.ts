import { afterEach, expect, it, vi } from 'vitest'
import type * as Fs from 'node:fs'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  statSync,
  readFileSync,
  realpathSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AppRuntimeLocator } from './AppRuntimeLocator'
import { RuntimeManifestSchema } from '../../shared/RuntimeManifest'

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>()
  return { ...fs, statSync: vi.fn(fs.statSync), readFileSync: vi.fn(fs.readFileSync) }
})

const roots: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
  roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }))
})
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'redencut-runtime-'))
  roots.push(root)
  mkdirSync(join(root, 'bin'))
  const executable = '#!/bin/sh\nexit 0\n'
  writeFileSync(join(root, 'bin', 'ffmpeg'), executable, { mode: 0o755 })
  const manifest = {
    schemaVersion: 1,
    runtimeId: 'test-runtime-1',
    platform: process.platform,
    arch: process.arch,
    executables: { ffmpeg: 'bin/ffmpeg', ffprobe: 'bin/ffmpeg' },
    components: [
      {
        name: 'ffmpeg',
        version: '7.1',
        license: 'LGPL-2.1-or-later',
        sourceUrl: 'https://ffmpeg.org/',
      },
    ],
    files: [{ path: 'bin/ffmpeg', sha256: createHash('sha256').update(executable).digest('hex') }],
  }
  const save = () => writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest))
  save()
  const locator = (packaged = false) =>
    new AppRuntimeLocator({
      packaged,
      resourcesPath: join(root, 'resources'),
      appPath: root,
      env: {
        REDENCUT_RUNTIME_ROOT: root,
        REDENCUT_FFMPEG_PATH: process.execPath,
        PATH: process.env.PATH,
      },
    })
  return { root, manifest, save, locator }
}
it('selects only the managed executable, ignoring legacy individual overrides', () => {
  const f = fixture()
  expect(f.locator().getFfmpegPath()).toBe(join(f.root, 'bin/ffmpeg'))
})
it('validates the optional Vulkan path independently of the CPU binary', () => {
  const f = fixture()
  Object.assign(f.manifest.executables, {
    'whisper-cli': 'bin/ffmpeg',
    'whisper-vulkan': 'bin/vulkan.exe',
  })
  writeFileSync(join(f.root, 'bin/vulkan.exe'), 'changed', { mode: 0o755 })
  f.manifest.files.push({ path: 'bin/vulkan.exe', sha256: '0'.repeat(64) })
  f.save()
  const locator = f.locator()
  expect(() => locator.getWhisperExecutablePath('whisper-vulkan')).toThrow('integrity-failed')
  expect(locator.getWhisperExecutablePath()).toBe(join(f.root, 'bin/ffmpeg'))
})
it('fails without a managed manifest even when a legacy executable is valid', () => {
  const f = fixture()
  rmSync(join(f.root, 'manifest.json'))
  expect(() => f.locator().getFfmpegPath()).toThrow('runtime-unavailable:ffmpeg:missing')
})
it('packaged resolution ignores all developer overrides', () => {
  const f = fixture()
  expect(() => f.locator(true).getFfmpegPath()).toThrow('runtime-unavailable:ffmpeg:missing')
})
it('rejects a runtime for a different architecture', () => {
  const f = fixture()
  f.manifest.arch = process.arch === 'arm64' ? 'x64' : 'arm64'
  f.save()
  expect(() => f.locator().getFfmpegPath()).toThrow('wrong-architecture')
})
it('rejects an executable whose contents changed after installation', () => {
  const f = fixture()
  writeFileSync(join(f.root, 'bin/ffmpeg'), '#!/bin/sh\necho tampered\n')
  expect(() => f.locator().getFfmpegPath()).toThrow('integrity-failed')
})
it('rechecks an executable removed after its first successful resolution', () => {
  const f = fixture()
  const locator = f.locator()
  locator.getFfmpegPath()
  rmSync(join(f.root, 'bin/ffmpeg'))
  expect(() => locator.getFfmpegPath()).toThrow('missing')
})
it('rejects parent traversal in a manifest entrypoint', () => {
  const f = fixture()
  f.manifest.executables.ffmpeg = '../outside'
  f.save()
  expect(() => f.locator().getFfmpegPath()).toThrow('invalid-manifest')
})
it('rejects an entrypoint symlink escaping the runtime root', () => {
  const f = fixture()
  rmSync(join(f.root, 'bin/ffmpeg'))
  symlinkSync(process.execPath, join(f.root, 'bin/ffmpeg'))
  expect(() => f.locator().getFfmpegPath()).toThrow('invalid-path')
})
it('requires the executable to be included in the integrity inventory', () => {
  const f = fixture()
  f.manifest.files[0].path = 'bin/other'
  f.save()
  expect(() => f.locator().getFfmpegPath()).toThrow('invalid-manifest')
})
it('reports missing optional speech without disabling valid audio tools', () => {
  const f = fixture()
  const locator = f.locator()
  expect(locator.getFfmpegPath()).toBe(join(f.root, 'bin/ffmpeg'))
  expect(() => locator.getSpeechPythonPath()).toThrow('runtime-unavailable:python:missing')
})
function warmWithFixedManifestStats() {
  const f = fixture()
  const path = join(f.root, 'manifest.json')
  const original = readFileSync(path, 'utf8')
  const stat = statSync(path)
  const realStat = vi.mocked(statSync).getMockImplementation()!
  vi.mocked(statSync).mockImplementation((file) => {
    const current = realStat(file)
    return file === path ? stat : current
  })
  const locator = f.locator()
  locator.getFfmpegPath()
  return { ...f, locator, path, original }
}

it('accepts a repaired executable when replacement manifest metadata is identical', () => {
  const f = warmWithFixedManifestStats()
  const replacement = '#!/bin/sh\necho repaired\n'
  writeFileSync(join(f.root, 'bin/ffmpeg'), replacement)
  f.manifest.runtimeId = 'test-runtime-2'
  f.manifest.files[0].sha256 = createHash('sha256').update(replacement).digest('hex')
  f.save()
  expect(readFileSync(f.path).length).toBe(Buffer.byteLength(f.original))
  expect(f.locator.getFfmpegPath()).toBe(join(f.root, 'bin/ffmpeg'))
})

it('rechecks a cached executable when only its manifest digest changes', () => {
  const f = warmWithFixedManifestStats()
  f.manifest.files[0].sha256 = '0'.repeat(64)
  f.save()
  expect(() => f.locator.getFfmpegPath()).toThrow('integrity-failed')
  writeFileSync(f.path, f.original)
  expect(f.locator.getFfmpegPath()).toBe(join(f.root, 'bin/ffmpeg'))
})

it.each([
  ['malformed JSON', 'invalid-manifest'],
  ['invalid schema', 'invalid-manifest'],
  ['foreign platform', 'wrong-architecture'],
  ['missing file', 'missing'],
])('rejects a warm manifest with %s and recovers', (change, reason) => {
  const f = warmWithFixedManifestStats()
  if (change === 'missing file') rmSync(f.path)
  else {
    const text =
      change === 'malformed JSON'
        ? f.original.slice(1)
        : change === 'invalid schema'
          ? JSON.stringify({ ...f.manifest, schemaVersion: 2 })
          : JSON.stringify({
              ...f.manifest,
              platform: process.platform === 'linux' ? 'win32' : 'linux',
            })
    writeFileSync(f.path, text.padEnd(f.original.length))
  }
  expect(() => f.locator.getFfmpegPath()).toThrow(`runtime-unavailable:ffmpeg:${reason}`)
  writeFileSync(f.path, f.original)
  expect(f.locator.getFfmpegPath()).toBe(join(f.root, 'bin/ffmpeg'))
})

it('reuses the parsed manifest and verified executable on unchanged lookups', () => {
  const f = fixture()
  const locator = f.locator()
  const parse = vi.spyOn(RuntimeManifestSchema, 'parse')
  const executable = realpathSync(join(f.root, 'bin/ffmpeg'))
  for (let i = 0; i < 5; i++) locator.getFfmpegPath()
  expect(parse).toHaveBeenCalledTimes(1)
  expect(vi.mocked(readFileSync).mock.calls.filter(([file]) => file === executable)).toHaveLength(1)
})

it('describes the selected root without requiring an installed runtime', () => {
  const appPath = join(tmpdir(), 'runtime-display-project')
  const runtime = new AppRuntimeLocator({ packaged: false, resourcesPath: '', appPath, env: {} })
  expect(runtime.getLocation()).toEqual({
    root: join(appPath, '.runtime', `${process.platform}-${process.arch}`),
    displayPath: `.runtime/${process.platform}-${process.arch}`,
  })
  const overridden = new AppRuntimeLocator({
    packaged: false,
    resourcesPath: '',
    appPath,
    env: { REDENCUT_RUNTIME_ROOT: '/opt/custom-runtime' },
  })
  expect(overridden.getLocation().displayPath).toBe(resolve('/opt/custom-runtime'))
})

it('uses bundled NLTK data even when the user supplies a different data directory', () => {
  const f = fixture()
  expect(f.locator().getSpeechEnvironment({ NLTK_DATA: '/user/cache' }).NLTK_DATA).toBe(
    join(f.root, 'nltk_data'),
  )
})
