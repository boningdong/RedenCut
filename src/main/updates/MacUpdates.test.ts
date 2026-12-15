import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { macUpdates } from './MacUpdates'

const mock = vi.hoisted(() => ({
  latest: vi.fn(),
  getVersion: vi.fn(),
  getPath: vi.fn(),
  focus: vi.fn(),
}))
vi.mock('./ReleaseFeed', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  latestRelease: mock.latest,
}))
vi.mock('electron', async () => ({
  app: { isPackaged: true, getVersion: mock.getVersion, getPath: mock.getPath, focus: mock.focus },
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
let profile: string
function editorWindow() {
  return {
    webContents: Object.assign(new EventEmitter(), { isCrashed: () => false }),
    isDestroyed: vi.fn(() => false),
    isMinimized: () => true,
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
  }
}
function launch(editor = editorWindow()) {
  return macUpdates(editor as unknown as BrowserWindow)!
}
beforeEach(() => {
  profile = mkdtempSync(join(tmpdir(), 'update-profile-'))
  mock.getPath.mockReturnValue(profile)
  vi.stubGlobal(
    'process',
    Object.create(original, {
      platform: { value: 'darwin' },
      arch: { value: 'arm64' },
      resourcesPath: { value: profile },
    }),
  )
  mock.getVersion.mockReturnValue('1.0.0')
  writeFileSync(join(profile, 'app-update.yml'), JSON.stringify({ mode: 'release' }))
  mock.latest.mockResolvedValue({ version: info.version })
  updater.checkForUpdates.mockResolvedValue({ isUpdateAvailable: true, updateInfo: info })
  updater.downloadUpdate.mockResolvedValue([])
})
afterEach(() => {
  rmSync(profile, { recursive: true, force: true })
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  updater.removeAllListeners()
  native.removeAllListeners()
})
it('pins one stable ZIP and waits for native staging after ZIP completion', async () => {
  const source = launch()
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
  const source = launch()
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
  await expect(launch().check()).rejects.toThrow('manifest')
  expect(updater.downloadUpdate).not.toHaveBeenCalled()
})
it('skips non-newer releases and never enables ordinary test packages', async () => {
  mock.getVersion.mockReturnValue('1.2.0')
  expect(await launch().check()).toBeNull()
  expect(updater.checkForUpdates).not.toHaveBeenCalled()
  for (const mode of ['standard', 'signed', 'update-test']) {
    writeFileSync(join(profile, 'app-update.yml'), JSON.stringify({ mode }))
    expect(launch()).toBeUndefined()
  }
})

async function stagedUpdate() {
  const source = launch()
  await source.check()
  const pending = source.stage(vi.fn())
  ;(native as EventEmitter).emit('update-downloaded')
  await pending
  return source
}

it.each(['release', 'update-test'])(
  'activates the %s editor once after load, never on reload or later launch',
  async (mode) => {
    if (mode === 'update-test') {
      writeFileSync(
        join(profile, 'app-update.yml'),
        JSON.stringify({
          mode,
          identity: 'dev.redencut.app.test.r42a1',
          target: info.version,
          url: 'http://127.0.0.1:49372/',
        }),
      )
    }
    const source = await stagedUpdate()
    source.install()
    expect(updater.quitAndInstall).toHaveBeenCalledOnce()
    mock.getVersion.mockReturnValue(info.version)
    const editor = editorWindow()
    launch(editor)
    expect(mock.focus).not.toHaveBeenCalled()
    editor.webContents.emit('did-finish-load')
    expect(mock.focus).toHaveBeenCalledExactlyOnceWith({ steal: true })
    expect(editor.restore).toHaveBeenCalledOnce()
    expect(editor.show).toHaveBeenCalledOnce()
    expect(editor.focus).toHaveBeenCalledOnce()
    editor.webContents.emit('did-finish-load')
    const later = editorWindow()
    launch(later)
    later.webContents.emit('did-finish-load')
    expect(mock.focus).toHaveBeenCalledOnce()
    expect(editor.focus).toHaveBeenCalledOnce()
    expect(later.focus).not.toHaveBeenCalled()
  },
)

it.each([
  'ordinary quit',
  'failed restart',
  'wrong version',
  'different executable',
  'copied profile',
  'expired',
  'destroyed',
])('does not activate after %s', async (scenario) => {
  const source = await stagedUpdate()
  if (scenario === 'failed restart') {
    updater.quitAndInstall.mockImplementationOnce(() => {
      throw new Error('install failed')
    })
    expect(() => source.install()).toThrow('install failed')
  } else if (scenario !== 'ordinary quit') source.install()
  if (scenario !== 'wrong version') mock.getVersion.mockReturnValue(info.version)
  if (scenario === 'different executable')
    Object.defineProperty(process, 'execPath', { value: '/other/RedenCut' })
  if (scenario === 'copied profile') mock.getPath.mockReturnValue(`${profile}/.`)
  const editor = editorWindow()
  launch(editor)
  if (scenario === 'expired') vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 180_000)
  if (scenario === 'destroyed') editor.isDestroyed.mockReturnValue(true)
  editor.webContents.emit('did-finish-load')
  expect(mock.focus).not.toHaveBeenCalled()
  expect(editor.show).not.toHaveBeenCalled()
  expect(editor.focus).not.toHaveBeenCalled()
})

it('discards an unmatched restart instead of activating a later matching launch', async () => {
  const source = await stagedUpdate()
  source.install()
  launch()
  mock.getVersion.mockReturnValue(info.version)
  const later = editorWindow()
  launch(later)
  later.webContents.emit('did-finish-load')
  expect(mock.focus).not.toHaveBeenCalled()
  expect(later.focus).not.toHaveBeenCalled()
})

it('still installs when the profile cannot store a focus hint', async () => {
  const source = await stagedUpdate()
  rmSync(profile, { recursive: true })
  source.install()
  expect(updater.quitAndInstall).toHaveBeenCalledOnce()
})
