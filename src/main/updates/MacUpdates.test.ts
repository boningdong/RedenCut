import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { macUpdates } from './MacUpdates'

const mock = vi.hoisted(() => ({ read: vi.fn(), latest: vi.fn(), getVersion: vi.fn() }))
vi.mock('node:fs', () => ({ readFileSync: mock.read }))
vi.mock('./ReleaseFeed', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  latestRelease: mock.latest,
}))
vi.mock('electron', async () => ({
  app: { isPackaged: true, getVersion: mock.getVersion },
  autoUpdater: new (await import('node:events')).EventEmitter(),
}))
vi.mock('electron-updater', () => ({
  MacUpdater: class {
    constructor() {
      return updater
    }
  },
}))
const updater = Object.assign(new EventEmitter(), {
  checkForUpdates: vi.fn(),
  setFeedURL: vi.fn(),
  downloadUpdate: vi.fn(),
  quitAndInstall: vi.fn(),
})
import { autoUpdater as native } from 'electron'
const original = process
const file = { url: 'RedenCut-1.1.0-arm64.zip', sha512: 'A'.repeat(86) + '==' }
const info = { version: '1.1.0', files: [file] }
beforeEach(() => {
  vi.stubGlobal(
    'process',
    Object.create(original, {
      platform: { value: 'darwin' },
      arch: { value: 'arm64' },
      resourcesPath: { value: '/fixture' },
    }),
  )
  mock.getVersion.mockReturnValue('1.0.0')
  mock.read.mockReturnValue(JSON.stringify({ mode: 'release' }))
  mock.latest.mockResolvedValue({ version: info.version })
  updater.checkForUpdates.mockResolvedValue({ isUpdateAvailable: true, updateInfo: info })
  updater.downloadUpdate.mockResolvedValue([])
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  updater.removeAllListeners()
  native.removeAllListeners()
})
it('pins one stable ZIP and waits for native staging after ZIP completion', async () => {
  const source = macUpdates()!
  await source.check()
  expect(updater.setFeedURL).toHaveBeenCalledWith({
    provider: 'generic',
    url: 'https://github.com/boningdong/RedenCut/releases/download/v1.1.0/',
  })
  const done = vi.fn()
  const pending = source.stage(vi.fn()).then(done)
  updater.emit('update-downloaded')
  await new Promise((resolve) => setImmediate(resolve))
  expect(done).not.toHaveBeenCalled()
  ;(native as EventEmitter).emit('update-downloaded')
  await pending
  expect(done).toHaveBeenCalledOnce()
  expect(native.listenerCount('error')).toBe(0)
  expect(updater.quitAndInstall).not.toHaveBeenCalled()
})
it('rejects a native staging failure and removes listeners', async () => {
  const source = macUpdates()!
  await source.check()
  const stage = source.stage(vi.fn())
  ;(native as EventEmitter).emit('error', new Error())
  await expect(stage).rejects.toThrow('staging')
  expect(native.listenerCount('update-downloaded')).toBe(0)
})
it.each([
  { version: '1.2.0' },
  { files: [{ ...file, url: '../bad.zip' }] },
  { files: [{ ...file, url: 'https://elsewhere.example/file.zip' }] },
  { files: [{ ...file, sha512: '' }] },
])('rejects invalid manifest %j', async (override) => {
  updater.checkForUpdates.mockResolvedValue({
    isUpdateAvailable: true,
    updateInfo: { ...info, ...override },
  })
  await expect(macUpdates()!.check()).rejects.toThrow('manifest')
  expect(updater.downloadUpdate).not.toHaveBeenCalled()
})
it('skips non-newer releases and never enables ordinary test packages', async () => {
  mock.getVersion.mockReturnValue('1.2.0')
  expect(await macUpdates()!.check()).toBeNull()
  expect(updater.checkForUpdates).not.toHaveBeenCalled()
  for (const mode of ['standard', 'signed', 'update-test']) {
    mock.read.mockReturnValue(JSON.stringify({ mode }))
    expect(macUpdates()).toBeUndefined()
  }
})
