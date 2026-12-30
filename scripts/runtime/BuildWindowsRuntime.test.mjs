import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { windowsManifest } from './BuildWindowsRuntime.mjs'
import { readRuntimeLock } from './RuntimeLock.mjs'
import { sha256File } from './RuntimeIntegrity.mjs'
import { validateRuntimeDirectory } from './RuntimeVerifier.mjs'
import { probeRuntimeLoads } from './ProbeRuntimeLoads.mjs'

const lock = await readRuntimeLock({ platform: 'win32' })
const pyav = {
  version: '15.1.0',
  license: 'BSD-3-Clause',
  url: 'https://example.org/av.tar.gz',
  sha256: 'b'.repeat(64),
  recipeSha256: 'a'.repeat(64),
}
const paths = [
  'bin/ffmpeg.exe',
  'bin/ffprobe.exe',
  'bin/avcodec-61.dll',
  'python/python.exe',
  'python/LICENSE.txt',
  'whisper/cpu/whisper-cli.exe',
  'whisper/vulkan/whisper-cli.exe',
  'inputs.json',
  'inventory.json',
  'build.sh',
  'whisper/inputs.json',
  'worker-inputs.json',
  'models.json',
  'whisper/LICENSE',
  'FFmpeg-COPYING.txt',
  'LAME-COPYING.txt',
  'nltk_data/tokenizers/punkt_tab/README',
  'build_pyav.py',
  'python/Lib/site-packages/av.dist-info/licenses/LICENSE.txt',
]

test('Windows composition preserves worker provenance, excludes the audio SDK and binds generation to inventory', () => {
  const files = paths.map((path) => ({ path, sha256: 'a'.repeat(64) }))
  const manifest = windowsManifest(lock, files, pyav)
  assert.equal(manifest.components.find((c) => c.name === 'pyav').sourceSha256, pyav.sha256)
  assert.throws(
    () => windowsManifest(lock, files, { ...pyav, recipeSha256: 'c'.repeat(64) }),
    /recipe hash mismatch/,
  )
  assert.equal(manifest.executables.python, 'python/python.exe')
  assert.equal(manifest.executables['whisper-cli'], 'whisper/cpu/whisper-cli.exe')
  assert.equal(manifest.executables['whisper-vulkan'], 'whisper/vulkan/whisper-cli.exe')
  assert.equal(
    manifest.components.find((c) => c.name === 'pythonDistribution').sourceSha256,
    lock.sources.pythonDistribution.sha256,
  )
  assert.deepEqual(manifest.files, files)
  assert.throws(
    () =>
      windowsManifest(
        lock,
        files.filter((f) => f.path !== 'worker-inputs.json'),
      ),
    /worker-inputs/,
  )
  assert.throws(
    () =>
      windowsManifest(lock, [...files, { path: 'sdk/include/header.h', sha256: 'b'.repeat(64) }]),
    /audio SDK/,
  )
  assert.notEqual(manifest.runtimeId, windowsManifest(lock, files.slice(0, -1), pyav).runtimeId)
})

test('Windows verification rejects unrecorded DLLs and modified worker provenance', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'windows-runtime-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const files = []
  for (const path of paths) {
    const file = join(root, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, path)
    files.push({ path, sha256: await sha256File(file) })
  }
  const manifest = windowsManifest(lock, files, {
    ...pyav,
    recipeSha256: await sha256File(join(root, 'build_pyav.py')),
  })
  await writeFile(join(root, 'manifest.json'), JSON.stringify(manifest))
  assert.deepEqual(await validateRuntimeDirectory(root), manifest)
  const extra = join(root, 'bin', 'unknown.dll')
  await writeFile(extra, 'extra')
  await assert.rejects(validateRuntimeDirectory(root), /Unexpected runtime file/)
  await rm(extra)
  await writeFile(join(root, 'worker-inputs.json'), 'changed')
  await assert.rejects(validateRuntimeDirectory(root), /integrity failure for worker-inputs/)
})

test('load probes never start optional Vulkan and still require CPU recognition', async () => {
  const executables = { 'whisper-vulkan': 'absent.exe' }
  await probeRuntimeLoads(tmpdir(), { executables })
  executables['whisper-cli'] = 'absent.exe'
  await assert.rejects(probeRuntimeLoads(tmpdir(), { executables }), /whisper-cli failed/)
})
