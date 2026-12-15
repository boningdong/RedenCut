import { app, autoUpdater as native, shell, type BrowserWindow } from 'electron'
import { readFileSync, mkdirSync, appendFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MacUpdater } from 'electron-updater'
import { latestRelease, releaseDirectory } from './ReleaseFeed'
import type { UpdateSource } from './UpdateController'

// Only the sealed package can select a feed. No environment or renderer override.
function packageConfig() {
  if (!app.isPackaged || process.platform !== 'darwin' || process.arch !== 'arm64') return
  let config
  try {
    config = JSON.parse(readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8'))
  } catch {
    return
  }
  const test =
    config?.mode === 'update-test' && /^dev\.redencut\.app\.test\.[a-z0-9]+$/.test(config.identity)
  if (!test && config?.mode !== 'release') return
  if (
    test &&
    (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/$/.test(config.url) ||
      !/^\d+\.\d+\.\d+$/.test(config.target))
  )
    return
  if (test && config.url !== 'http://127.0.0.1:49372/') return
  return config
}

// A Squirrel relaunch does not retain command-line profile flags.
export function isolateUpgradeRun() {
  const config = packageConfig()
  if (config?.mode !== 'update-test') return
  const profile = join(app.getPath('appData'), config.identity)
  mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.setAppLogsPath(join(profile, 'logs'))
  app.once('ready', () => {
    appendFileSync(
      join(profile, 'launches.jsonl'),
      JSON.stringify({
        pid: process.pid,
        version: app.getVersion(),
        executable: process.execPath,
        at: Date.now(),
      }) + '\n',
    )
  })
}

const restartLifetime = 120_000

// Squirrel launches a new process without our arguments. Consume the intent even on mismatch.
function focusAfterRestart(editor: BrowserWindow, marker: string) {
  let intent
  try {
    const data = readFileSync(marker, 'utf8')
    unlinkSync(marker)
    intent = JSON.parse(data)
  } catch {
    return
  }
  if (
    intent?.version !== app.getVersion() ||
    intent.executable !== process.execPath ||
    intent.profile !== app.getPath('userData') ||
    !Number.isSafeInteger(intent.at) ||
    intent.at > Date.now()
  )
    return
  const expires = intent.at + restartLifetime
  editor.webContents.once('did-finish-load', () => {
    if (Date.now() >= expires || editor.isDestroyed() || editor.webContents.isCrashed()) return
    app.focus({ steal: true })
    if (editor.isMinimized()) editor.restore()
    editor.show()
    editor.focus()
  })
}

export function macUpdates(editor: BrowserWindow): UpdateSource | undefined {
  const config = packageConfig()
  if (!config) return
  const profile = app.getPath('userData')
  const marker = join(profile, 'update-restart.json')
  focusAfterRestart(editor, marker)
  const test = config.mode === 'update-test'
  const updater = new MacUpdater()
  updater.logger = null
  updater.allowDowngrade = false
  updater.allowPrerelease = false
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = true
  updater.disableDifferentialDownload = true
  // Errors are handled at the invoking check/stage boundary.
  updater.on('error', () => {})
  let verified = false
  let offeredVersion: string | undefined
  let stagedVersion: string | undefined
  return {
    async check() {
      const target = test
        ? { version: String(config.target), highlights: { en: [], 'zh-CN': [] } }
        : await latestRelease()
      if (!target) return null
      const parts = app.getVersion().split('-')[0].split('.').map(Number)
      const difference =
        target.version
          .split('.')
          .map((v, i) => Number(v) - parts[i])
          .find(Boolean) ?? 0
      if (difference < 0 || (!difference && !app.getVersion().includes('-'))) return null
      verified = false
      updater.setFeedURL({
        provider: 'generic',
        url: test ? config.url : releaseDirectory(target.version),
      })
      const result = await updater.checkForUpdates()
      const info = result?.updateInfo
      if (
        !result?.isUpdateAvailable ||
        info?.version !== target.version ||
        info.files?.length !== 1 ||
        info.files[0].url !== `RedenCut-${target.version}-arm64.zip` ||
        !/^[A-Za-z0-9+/]{86}==$/.test(info.files[0].sha512)
      )
        throw new Error('Invalid update manifest')
      verified = true
      offeredVersion = target.version
      return target
    },
    async stage(progress) {
      if (!verified) {
        const expected = offeredVersion
        const refreshed = await this.check()
        if (!expected || refreshed?.version !== expected) {
          verified = false
          offeredVersion = expected
          throw new Error('Update requires another check')
        }
      }
      // MacUpdater emits its own completion before Squirrel validates the app.
      await new Promise<void>((resolve, reject) => {
        const report = ({ percent }: { percent: number }) => progress(percent)
        function cleanup() {
          updater.off('download-progress', report)
          native.off('error', fail)
          native.off('update-downloaded', ready)
        }
        function fail() {
          cleanup()
          reject(new Error('Update staging failed'))
        }
        function ready() {
          cleanup()
          stagedVersion = offeredVersion
          resolve()
        }
        native.once('error', fail)
        native.once('update-downloaded', ready)
        updater.on('download-progress', report)
        void updater.downloadUpdate().catch(fail)
      })
    },
    install() {
      // Only the explicit restart callback runs here, after the dirty-project guard approves.
      if (!stagedVersion) throw new Error('Missing staged update')
      const intent = {
        version: stagedVersion,
        executable: process.execPath,
        profile,
        at: Date.now(),
      }
      let written = false
      try {
        writeFileSync(marker, JSON.stringify(intent), { flag: 'wx', mode: 0o600 })
        written = true
      } catch {
        // A focus hint must never block installation.
      }
      try {
        updater.quitAndInstall()
      } catch (error) {
        if (written) unlinkSync(marker)
        throw error
      }
    },
    open: (url) => shell.openExternal(url),
  }
}
