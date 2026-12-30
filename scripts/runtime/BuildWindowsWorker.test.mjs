import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { downloadRuntimeSource } from './DownloadRuntimeSource.mjs'
import { join } from 'node:path'
import test from 'node:test'
import { readRuntimeLock, verifyPythonDependencyInputs } from './RuntimeLock.mjs'
import { buildWindowsWorker, workerInputs, workerBuildEnvironment } from './BuildWindowsWorker.mjs'

test('Windows worker uses native tools with shared frozen dependency hashes and sentence data', async () => {
  const windows = await readRuntimeLock({ platform: 'win32' })
  const mac = await readRuntimeLock({ platform: 'darwin' })
  const inputs = workerInputs(windows)
  assert.match(inputs.pythonDistribution.archive, /x86_64-pc-windows-msvc/)
  assert.equal(inputs.pythonDistribution.version, mac.sources.pythonDistribution.version)
  assert.equal(inputs.uv.executable, 'uv.exe')
  assert.equal(inputs.uv.version, mac.buildTools.uv.version)
  assert.deepEqual(inputs.punktTab, mac.data.punktTab)
  assert.deepEqual(windows.pythonDependencies, mac.pythonDependencies)
  await verifyPythonDependencyInputs(windows, join(import.meta.dirname, '../../speech-worker'))
  for (const pin of Object.values(inputs)) {
    const digest = pin.sha256
    delete pin.sha256
    assert.throws(() => workerInputs(windows), /Missing Windows worker pin/)
    pin.sha256 = digest
  }
})

test('worker rejects corrupt cached archives and mismatched dependency hashes', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'worker-pins-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const lock = await readRuntimeLock({ platform: 'win32' })
  for (const pin of Object.values(workerInputs(lock))) {
    await writeFile(join(root, pin.archive), 'tampered')
    await assert.rejects(downloadRuntimeSource(pin, root), /Cached source hash mismatch/)
  }
  for (const key of ['pyprojectSha256', 'uvLockSha256']) {
    const altered = structuredClone(lock)
    altered.pythonDependencies[key] = '0'.repeat(64)
    await assert.rejects(
      verifyPythonDependencyInputs(altered, join(import.meta.dirname, '../../speech-worker')),
      /do not match/,
    )
  }
})

test('worker builds do not inherit credentials, configuration or global installations', () => {
  const env = workerBuildEnvironment('temporary', 'portable-python', 'C:\\Windows')
  assert.equal(env.UV_PYTHON, 'portable-python')
  assert.equal(env.UV_CACHE_DIR, join('temporary', 'uv'))
  assert.equal(env.UV_NO_CONFIG, '1')
  assert.equal(env.UV_NO_PYTHON_DOWNLOADS, '1')
  assert.equal(env.UV_LINK_MODE, 'copy')
  assert.equal(env.USERPROFILE, 'temporary')
  assert.equal(env.PYTHONPATH, undefined)
  assert.equal(env.HF_TOKEN, undefined)
})

test('unsupported targets cannot start worker setup', async (t) => {
  if (process.platform === 'win32' && process.arch === 'x64') return t.skip('supported host')
  await assert.rejects(buildWindowsWorker(), /requires win32-x64/)
})
