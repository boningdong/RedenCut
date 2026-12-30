import assert from 'node:assert/strict'
import test from 'node:test'
import { readRuntimeLock } from './RuntimeLock.mjs'
import { buildWindowsWhisper, whisperFlags, whisperInputs } from './BuildWindowsWhisper.mjs'

test('Windows recognition shares the locked whisper source and requires every tool digest', async () => {
  const windows = await readRuntimeLock({ platform: 'win32' })
  const inputs = whisperInputs(windows)
  assert.deepEqual(
    inputs.whisperCpp,
    (await readRuntimeLock({ platform: 'darwin' })).sources.whisperCpp,
  )
  assert.equal(inputs.uv, undefined)
  for (const name of [
    'cmake',
    'ninja',
    'llvmMingw',
    'vulkanHeaders',
    'vulkanLoader',
    'spirvHeaders',
    'shaderc',
  ]) {
    const lock = structuredClone(windows)
    delete lock.buildTools[name].sha256
    assert.throws(() => whisperInputs(lock), new RegExp(`Missing Windows whisper pin: ${name}`))
  }
})

test('CPU and Vulkan use the same portable baseline and explicitly select the backend', () => {
  const cpu = whisperFlags(false)
  assert.ok(cpu.includes('-DGGML_NATIVE=OFF'))
  assert.ok(cpu.includes('-DBUILD_SHARED_LIBS=OFF'))
  assert.ok(cpu.includes('-DGGML_VULKAN=OFF'))
  assert.deepEqual(
    whisperFlags(true),
    cpu.map((flag) => flag.replace('VULKAN=OFF', 'VULKAN=ON')),
  )
})

test('other platforms cannot start a Windows recognition build', async (t) => {
  if (process.platform === 'win32' && process.arch === 'x64') return t.skip('supported host')
  await assert.rejects(buildWindowsWhisper(), /requires win32-x64/)
})
