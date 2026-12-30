import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { getWhisperPath } from '../../runtime/AppRuntimeLocator'
import { runWhisperBackend } from './WhisperBackend'

vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  existsSync: vi.fn(),
}))
vi.mock('../../runtime/AppRuntimeLocator', () => ({ getWhisperPath: vi.fn() }))

const success = { code: 0, signal: null, diagnostics: '' }
const lost = { code: 1, signal: null, diagnostics: 'ggml_vulkan: device lost on Vulkan0' }
const run = vi.fn(async () => success)
beforeEach(() => {
  vi.stubGlobal('process', { ...process, platform: 'win32' })
  vi.stubEnv('SystemRoot', 'C:\\Windows')
  vi.mocked(existsSync).mockReturnValue(true)
  vi.mocked(getWhisperPath).mockReturnValue('vulkan.exe')
  run.mockClear()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
const recognize = (signal = new AbortController().signal) =>
  runWhisperBackend('cpu.exe', signal, undefined, run)

it('leaves Metal invocation unchanged', async () => {
  vi.stubGlobal('process', { ...process, platform: 'darwin' })
  await recognize()
  expect(run).toHaveBeenCalledExactlyOnceWith('cpu.exe', [])
})
it.each(['loader', 'binary'])('uses CPU without an optional %s', async (missing) => {
  if (missing === 'loader') vi.mocked(existsSync).mockReturnValue(false)
  else vi.mocked(getWhisperPath).mockReturnValue(null)
  await recognize()
  expect(run).toHaveBeenCalledExactlyOnceWith('cpu.exe', ['--no-gpu'])
})
it.each([
  lost,
  {
    ...lost,
    diagnostics:
      'whisper_init_with_params_no_state: exception during model load: vk::Device::allocateMemory: ErrorOutOfDeviceMemory',
  },
  { code: 0xc0000135, signal: null, diagnostics: '' },
])('retries an unavailable Vulkan device or loader once', async (exit) => {
  run.mockResolvedValueOnce(exit)
  await recognize()
  expect(run.mock.calls).toEqual([
    ['vulkan.exe', ['--device', '0'], { GGML_VK_DISABLE_COOPMAT: '1' }],
    ['cpu.exe', ['--no-gpu']],
  ])
})
it.each([
  success,
  { ...success, diagnostics: 'no GPU found' },
  { ...lost, diagnostics: 'failed to load model' },
  { ...lost, diagnostics: 'failed to read audio file' },
  { ...lost, diagnostics: 'failed to read audio file VK_ERROR_DEVICE_LOST.wav' },
])('preserves success and unrelated failures', async (exit) => {
  run.mockResolvedValueOnce(exit)
  expect(await recognize()).toBe(exit)
  expect(run).toHaveBeenCalledExactlyOnceWith('vulkan.exe', ['--device', '0'], {
    GGML_VK_DISABLE_COOPMAT: '1',
  })
})
it('never retries after cancellation', async () => {
  const controller = new AbortController()
  run.mockImplementationOnce(async () => {
    controller.abort()
    return lost
  })
  await expect(recognize(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(run).toHaveBeenCalledTimes(1)
})
