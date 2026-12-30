import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { checkRuntime } from './CheckRuntime.mjs'
import { sha256File } from './RuntimeIntegrity.mjs'
import { validateRuntimeManifest } from './RuntimeManifest.mjs'
import { setupRuntime } from './SetupRuntime.mjs'

const windows = { platform: 'win32', arch: 'x64', loadExecutables: false }
const audio = { ffmpeg: 'bin/ffmpeg.exe', ffprobe: 'bin/ffprobe.exe' }
const speech = { python: 'python/python.exe', 'whisper-cli': 'whisper/cpu/whisper-cli.exe' }
const vulkan = { 'whisper-vulkan': 'whisper/vulkan/whisper-cli.exe' }

async function fixture(root, runtimeId, executables) {
  const files = []
  for (const path of Object.values(executables)) {
    const file = join(root, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, runtimeId + path)
    files.push({ path, sha256: await sha256File(file) })
  }
  // The CI audio component is valid for the app's audio locator.
  const manifest = validateRuntimeManifest({
    schemaVersion: 1,
    runtimeId,
    platform: 'win32',
    arch: 'x64',
    executables,
    components: [
      {
        name: 'ffmpeg',
        version: '7.1.5',
        license: 'LGPL-2.1-or-later',
        sourceUrl: 'https://ffmpeg.org/',
      },
    ],
    files,
  })
  await writeFile(join(root, 'manifest.json'), JSON.stringify(manifest))
  return manifest
}

for (const [id, declared, missing] of [
  ['windows-ci-audio', audio, ['python', 'whisper-cli']],
  ['no-python', { ...audio, 'whisper-cli': speech['whisper-cli'], ...vulkan }, ['python']],
  ['no-recognition', { ...audio, python: speech.python }, ['whisper-cli']],
  ['vulkan-only', { ...audio, python: speech.python, ...vulkan }, ['whisper-cli']],
]) {
  test(`${id} cannot pass Windows readiness or replace the CPU runtime`, async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'windows-ready-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const bundleRoot = join(root, 'bundle')
    const runtimeRoot = join(root, 'installed')
    const prior = await fixture(runtimeRoot, 'complete', { ...audio, ...speech })
    await fixture(bundleRoot, id, declared)
    const result = await checkRuntime(bundleRoot, windows)
    assert.equal(result.status, 'integrity-failed')
    for (const name of missing) assert.match(result.message, new RegExp(name))
    await assert.rejects(setupRuntime({ bundleRoot, runtimeRoot }), { message: result.message })
    assert.deepEqual((await readdir(root)).sort(), ['bundle', 'installed'])
    assert.deepEqual(await checkRuntime(runtimeRoot, windows), {
      status: 'ready',
      runtimeId: 'complete',
      manifest: prior,
    })
  })
}

test('all required Windows entrypoints need a declaration, integrity record and file', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'windows-files-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [name, path] of Object.entries({ ...audio, ...speech })) {
    const manifest = await fixture(root, 'complete', { ...audio, ...speech })
    const record = join(root, 'manifest.json')
    const original = await readFile(record)
    const incomplete = structuredClone(manifest)
    delete incomplete.executables[name]
    await writeFile(record, JSON.stringify(incomplete))
    assert.match(
      (await checkRuntime(root, windows)).message,
      new RegExp(`missing required executable.*${name}`, 'i'),
    )
    manifest.files = manifest.files.filter((file) => file.path !== path)
    await writeFile(record, JSON.stringify(manifest))
    assert.match(
      (await checkRuntime(root, windows)).message,
      new RegExp(`Missing ${name} file record`),
    )
    await writeFile(record, original)
    await rm(join(root, path))
    assert.match((await checkRuntime(root, windows)).message, /Missing runtime executable/)
  }
})
