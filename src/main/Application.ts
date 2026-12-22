import { CrashRecoveryStore } from './project/CrashRecoveryStore'
import { DiagnosticChannels } from '../shared/DiagnosticBundleTypes'
import { UpdateChannels } from '../shared/UpdateTypes'
import { UpdateController, type UpdateSource } from './updates/UpdateController'
import { macUpdates } from './updates/MacUpdates'
import { appLogger } from './logging/AppLogger'
import { registerProjectMenu } from './ProjectMenu'
import { ProjectCloseGuard } from './project/ProjectCloseGuard'
import { registerPreparedAudioIpc } from './ipc/PreparedAudioIpc'
import { MediaRecoveryCoordinator } from './project/MediaRecoveryCoordinator'
import { MediaRecoveryService } from './project/MediaRecoveryService'
import { registerMediaRecoveryIpc } from './ipc/MediaRecoveryIpc'
import { registerSpeakerIdentityIpc } from './ipc/SpeakerIdentityIpc'
import appIcon from '../assets/icons/designs/neon-dark-lavender-1024.png?asset'
import { DevelopmentEnvironmentChecker } from './runtime/DevelopmentEnvironmentChecker'
import { createModelLoadValidator } from './resources/validateModelLoad'
import { readFile, rm } from 'node:fs/promises'
import { ModelManifestSchema } from '../shared/modelManifest.schema'
import { ResourceManager } from './resources/ResourceManager'
import { managedModelLocation } from './resources/ManagedModelLocation'
import { ModelRegistry } from './resources/ModelRegistry'
import { ModelDownloader } from './resources/ModelDownloader'
import { registerResourcesIpc } from './ipc/resources.ipc'
import { AppRuntimeLocator, configureAppRuntime } from './runtime/AppRuntimeLocator'
import { createTranslator } from '../shared/i18n/createTranslator'
import { AppPreferencesStore } from './preferences/AppPreferencesStore'
import { registerAppPreferencesIpc } from './ipc/appPreferences.ipc'
import { registerThemeIpc } from './ipc/ThemeIpc'
import { ThemeCatalog } from './preferences/ThemeCatalog'
import { NativeThemeDrops } from './preferences/NativeThemeDrops'
import { WorkspaceLayoutStore } from './preferences/WorkspaceLayoutStore'
import { registerWorkspaceLayoutIpc } from './ipc/workspaceLayout.ipc'
import { app, BrowserWindow, protocol, ipcMain, dialog } from 'electron'
import { join } from 'path'
import { createProjectDialogs } from './dialogs/createProjectDialogs'
import { startApplicationLifecycle } from './applicationLifecycle'
import { resolveModelsPath } from './resources/ModelsPath'
import { configureHarnessStartup } from './harnessStartup'
import { routeProjectShortcuts } from './projectShortcutRouting'
import { ExportCoordinator } from './audio/export/ExportCoordinator'
import { registerAudioIpc } from './ipc/audio.ipc'
import { registerProjectIpc } from './ipc/project.ipc'
import { registerRenderIpc } from './ipc/render.ipc'
import { registerTranscriptIpc } from './ipc/transcript.ipc'
import { registerSpeechAnalysisIpc } from './ipc/speechAnalysis.ipc'
import { registerSpeakerLabelIpc } from './ipc/speakerLabel.ipc'
import {
  PendingProjectOpenRegistry,
  removePendingProjectOpensOnSenderDestroyed,
} from './project/PendingProjectOpenRegistry'
import { CleanupWarningStore } from './project/CleanupWarningSink'
import { ProjectMutationCoordinator } from './project/ProjectMutationCoordinator'
import { ProjectTransitionCoordinator } from './project/ProjectTransitionCoordinator'
import type { ProjectSwitchSender } from './project/SessionSwitchBarrier'
import { SessionSwitchBarrier } from './project/SessionSwitchBarrier'
import { SessionJobRegistry } from './project/SessionJobRegistry'
import { WorkspaceController } from './project/WorkspaceController'
import { createCacheProtocolHandler } from './protocol/cacheProtocol'
import { createFileRangeResponse } from './protocol/fileRangeResponse'
import { DiagnosticLog } from './diagnostics/DiagnosticLog'
import { DiagnosticReport } from './diagnostics/DiagnosticReport'
import { registerDiagnosticsIpc } from './ipc/diagnostics.ipc'
import { HarnessDialogMailbox } from './dialogs/HarnessDialogMailbox'
import { AudioDropSessions, type AudioDropSource } from './audio/import/AudioDropSessions'

export function startRedenCut(
  audioDropSource?: AudioDropSource,
  mainOutputDirectory = __dirname,
  updateFixture?: (check: (automatic?: boolean) => void) => UpdateSource & { current: string },
): void {
  // Isolation must precede the single-instance lock and all workspace initialization.
  const harnessMode = configureHarnessStartup(app, process.env)

  function createWindow(): BrowserWindow {
    const window = new BrowserWindow({
      icon: appIcon,
      width: 1280,
      height: 800,
      minWidth: 900,
      minHeight: 600,
      backgroundColor: '#0f0f0f',
      titleBarStyle: 'hiddenInset',
      ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 14, y: 15 } } : {}),
      webPreferences: { preload: join(mainOutputDirectory, '../preload/index.js'), sandbox: false },
    })
    routeProjectShortcuts(window.webContents)
    window.webContents.on('will-navigate', (event, url) => {
      if (url.startsWith('file:')) event.preventDefault()
    })
    if (process.env['ELECTRON_RENDERER_URL'] && !harnessMode) {
      void window.loadURL(process.env['ELECTRON_RENDERER_URL'])
      window.webContents.openDevTools()
    } else {
      void window.loadFile(join(mainOutputDirectory, '../renderer/index.html'))
    }
    return window
  }

  function windowFor(sender: ProjectSwitchSender): BrowserWindow {
    return (
      BrowserWindow.getAllWindows().find((window) => window.webContents.id === sender.id) ??
      BrowserWindow.getFocusedWindow()!
    )
  }

  startApplicationLifecycle({
    app,
    preparePrimary: () => {
      protocol.registerSchemesAsPrivileged([
        { scheme: 'redencut', privileges: { secure: true, supportFetchAPI: true, stream: true } },
      ])
    },
    initialize: async (restart) => {
      if (process.platform === 'darwin') app.dock?.setIcon(appIcon)
      await appLogger.initialize(app.getPath('logs'))
      const diagnosticLog = await DiagnosticLog.create(app.getPath('logs'))
      const diagnosticReports = new DiagnosticReport(
        diagnosticLog,
        {
          appVersion: app.getVersion(),
          platform: process.platform,
          architecture: process.arch,
        },
        { messages: appLogger.writer, root: join(app.getPath('userData'), 'diagnostic-snapshots') },
      )
      const themes = new ThemeCatalog(join(app.getPath('userData'), 'themes'))
      const appPreferences = new AppPreferencesStore(
        join(app.getPath('userData'), 'app-preferences.json'),
        () => app.getPreferredSystemLanguages(),
        themes,
        appLogger.reportError,
      )
      await appPreferences.read().catch(appLogger.reportError)
      registerAppPreferencesIpc(appPreferences)
      const nativeThemeDrops = new NativeThemeDrops(
        (paths) => appPreferences.installNativeThemes(paths),
        appLogger.reportError,
      )
      registerThemeIpc(appPreferences, themes, nativeThemeDrops, appLogger.reportError)
      const runtime = new AppRuntimeLocator({
        packaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        appPath: app.isPackaged ? app.getAppPath() : join(mainOutputDirectory, '../..'),
      })
      configureAppRuntime(runtime)
      const manifestPath = app.isPackaged
        ? join(process.resourcesPath, 'speech-worker', 'models.json')
        : join(mainOutputDirectory, '../../speech-worker/models.json')
      const manifest = ModelManifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8')))
      // Retire only the app-owned credential. The developer's HF CLI login is untouched.
      await rm(join(app.getPath('userData'), 'secrets', 'huggingface.token'), {
        force: true,
      }).catch(() => {
        appLogger.warn('Could not remove the retired application credential file.')
      })
      const developmentEnvironment = app.isPackaged
        ? undefined
        : new DevelopmentEnvironmentChecker(runtime)
      const resources = new ResourceManager(
        manifest.models,
        new ModelRegistry(
          app.getPath('userData'),
          managedModelLocation({
            packaged: app.isPackaged,
            resourcesPath: process.resourcesPath,
            appPath: app.isPackaged ? app.getAppPath() : join(mainOutputDirectory, '../..'),
            userData: app.isPackaged || harnessMode ? app.getPath('userData') : undefined,
          }),
          resolveModelsPath({
            userData: app.isPackaged || harnessMode ? app.getPath('userData') : undefined,
            environment: app.isPackaged ? {} : process.env,
          }),
        ),
        new ModelDownloader(),
        createModelLoadValidator(runtime, manifestPath),
        developmentEnvironment,
        appPreferences,
      )
      registerResourcesIpc(resources)
      const translators = {
        en: createTranslator('en').getFixedT('en'),
        'zh-CN': createTranslator('zh-CN').getFixedT('zh-CN'),
      }
      const dialogs = createProjectDialogs(
        harnessMode,
        process.env,
        () => translators[appPreferences.getSnapshot().resolvedLocale],
      )
      registerDiagnosticsIpc(
        diagnosticReports,
        harnessMode
          ? async () => {
              const generation = process.env.REDENCUT_HARNESS_GENERATION
              if (!generation || !/^[1-9]\d*$/.test(generation))
                throw new Error('INVALID_HARNESS_GENERATION')
              return new HarnessDialogMailbox(
                join(
                  process.env.REDENCUT_HARNESS_RUN_DIRECTORY!,
                  `generation-${generation}`,
                  'dialogs',
                ),
              ).consume('diagnostic-report')
            }
          : undefined,
        () => appPreferences.getSnapshot().resolvedLocale,
      )
      const cleanupWarnings = new CleanupWarningStore()
      const controller = new WorkspaceController(
        undefined,
        cleanupWarnings,
        harnessMode ? 'create' : 'replace',
        () => ({
          locale: appPreferences.getSnapshot().resolvedLocale,
          directory: app.isPackaged
            ? join(process.resourcesPath, 'samples')
            : join(mainOutputDirectory, '../../src/assets/samples'),
        }),
        new CrashRecoveryStore(app.getPath('userData'), appLogger.reportError),
      )
      await controller.initialize(app.getPath('temp'))
      const jobs = new SessionJobRegistry()
      const mutations = new ProjectMutationCoordinator(controller, jobs)
      const barrier = new SessionSwitchBarrier()
      const pendingOpens = new PendingProjectOpenRegistry()
      const mediaRecovery = new MediaRecoveryCoordinator(
        new MediaRecoveryService(),
        (sender) => dialogs.importAudio(windowFor(sender), 'recovery'),
        (senderId, snapshot) => {
          const window = BrowserWindow.getAllWindows().find(
            (window) => window.webContents.id === senderId,
          )
          if (window && !window.webContents.isDestroyed())
            window.webContents.send('media-recovery:changed', snapshot)
        },
      )
      registerMediaRecoveryIpc(mediaRecovery)
      const transitions = new ProjectTransitionCoordinator({
        recoverMedia: (sender, workspace) =>
          mediaRecovery.recover(sender, workspace.root, workspace.project.audioSources),
        controller,
        jobs,
        barrier,
        chooseDirtyAction: (sender) => dialogs.dirtyProject(windowFor(sender)),
        chooseSaveDestination: (sender) => dialogs.saveProject(windowFor(sender)),
        chooseOpenDestination: (sender) => dialogs.openProject(windowFor(sender)),
      })
      registerProjectIpc(
        controller,
        transitions,
        pendingOpens,
        barrier,
        mutations,
        appLogger.reportError,
        dialogs,
      )
      const audioDrops =
        audioDropSource && new AudioDropSessions(() => controller.activeWorkspaceToken)
      registerAudioIpc(controller, jobs, appLogger.reportError, dialogs, audioDrops)
      registerPreparedAudioIpc(controller, jobs)
      registerTranscriptIpc(controller, jobs)
      // The structured boundary records speech causes without printing private Error text.
      registerSpeechAnalysisIpc(
        controller,
        jobs,
        () => {},
        {
          resources,
          preferences: appPreferences,
          runtime,
          manifestPath,
        },
        diagnosticLog,
      )
      registerSpeakerLabelIpc(controller)
      registerSpeakerIdentityIpc(controller)
      registerWorkspaceLayoutIpc(
        new WorkspaceLayoutStore(join(app.getPath('userData'), 'workspace-layout.json')),
      )
      registerRenderIpc(
        controller,
        jobs,
        appLogger.reportError,
        new ExportCoordinator({ cleanupWarningSink: cleanupWarnings }),
        dialogs,
      )
      protocol.handle(
        'redencut',
        createCacheProtocolHandler(
          () => ({
            root: controller.workspace.root,
            project: controller.workspace.project,
            workspaceToken: controller.activeWorkspaceToken,
          }),
          createFileRangeResponse,
        ),
      )

      const closeGuard = new ProjectCloseGuard()
      ipcMain.handle('project:close-response', (event, requestId: unknown, allowed: unknown) =>
        typeof requestId === 'string' && typeof allowed === 'boolean'
          ? closeGuard.respond(event.sender.id, requestId, allowed)
          : false,
      )
      let closeAllowed = false
      const createEditorWindow = () => {
        const editor = createWindow()
        if (audioDropSource) audioDrops?.connect(editor, nativeThemeDrops.wrap(audioDropSource))
        return editor
      }
      let window = createEditorWindow()
      const checkUpdates = () => {
        void ensureWindow()
          .then(() => {
            if (window.isMinimized()) window.restore()
            window.show()
            return updates?.check(true)
          })
          .catch(appLogger.reportError)
      }
      const fixture =
        harnessMode && updateFixture
          ? updateFixture((automatic): void => {
              if (automatic) void updates?.check()
              else checkUpdates()
            })
          : undefined
      const source = fixture ?? macUpdates(window)
      const updates = source
        ? new UpdateController(
            fixture?.current ?? app.getVersion(),
            source,
            (snapshot) => {
              if (!window.isDestroyed()) window.webContents.send(UpdateChannels.changed, snapshot)
            },
            restart,
          )
        : undefined
      const ownsEditor = (event: Electron.IpcMainInvokeEvent) =>
        !window.isDestroyed() &&
        event.sender === window.webContents &&
        !!event.senderFrame &&
        event.senderFrame === window.webContents.mainFrame
      ipcMain.handle(UpdateChannels.read, (event) =>
        ownsEditor(event) ? (updates?.snapshot ?? null) : null,
      )
      ipcMain.handle(UpdateChannels.action, (event, action, version) => {
        if (ownsEditor(event)) return updates?.action(action, version)
      })
      const menu = registerProjectMenu(
        window,
        () => appPreferences.getSnapshot().resolvedLocale,
        (command) => {
          void ensureWindow()
            .then(() => window.webContents.send('project:command', command))
            .catch(appLogger.reportError)
        },
        () => {
          void ensureWindow()
            .then(() => window.webContents.send(DiagnosticChannels.Open))
            .catch(appLogger.reportError)
        },
        updates ? checkUpdates : undefined,
      )
      appPreferences.subscribe(menu.refresh)
      const protectWindow = () => {
        window.on('close', (event) => {
          if (closeAllowed) return
          // No renderer project can have unsaved edits before its first load completes.
          if (!rendererLoaded) return
          event.preventDefault()
          void closeGuard
            .request(window.webContents)
            .then((allowed) => {
              if (!allowed || window.isDestroyed()) return
              closeAllowed = true
              window.close()
            })
            .catch(appLogger.reportError)
        })
      }
      let rendererLoaded = false
      let rendererFailed = false
      let departure: Promise<boolean> | null = null
      const requestDeparture = (): Promise<boolean> => {
        if (!departure)
          departure = decideDeparture().finally(() => {
            departure = null
          })
        return departure
      }
      const decideDeparture = async (): Promise<boolean> => {
        if (window.isDestroyed()) return true
        if (rendererFailed || window.webContents.isCrashed()) {
          const t = translators[appPreferences.getSnapshot().resolvedLocale]
          const result = await dialog.showMessageBox(window, {
            type: 'warning',
            message: t('app.editorUnavailable'),
            detail: t('app.editorUnavailableDetail'),
            buttons: [t('common.cancel'), t('app.closeWithoutSaving')],
            defaultId: 0,
            cancelId: 0,
          })
          return result.response === 1
        }
        return rendererLoaded ? closeGuard.request(window.webContents) : true
      }
      let rendererLoad: Promise<void> = Promise.resolve()
      const observeRendererLoad = () => {
        rendererLoaded = false
        rendererFailed = false
        window.webContents.once('did-fail-load', () => {
          rendererFailed = true
        })
        window.webContents.once('render-process-gone', () => {
          rendererFailed = true
        })
        removePendingProjectOpensOnSenderDestroyed(pendingOpens, window.webContents)
        rendererLoad = new Promise<void>((resolve) => {
          window.webContents.once('did-finish-load', () => {
            rendererLoaded = true
            resolve()
          })
          window.webContents.once('destroyed', resolve)
        })
      }
      const ensureWindow = async () => {
        if (window.isDestroyed()) {
          window = createEditorWindow()
          menu.replace(window)
          closeAllowed = false
          protectWindow()
          observeRendererLoad()
        }
        await rendererLoad
        if (window.isDestroyed() || !rendererLoaded)
          throw new Error('Primary window did not finish loading')
      }
      observeRendererLoad()
      protectWindow()
      updates?.start()
      app.on('activate', () => {
        void ensureWindow().catch(appLogger.reportError)
      })
      return {
        ensureWindow,
        isWindowDestroyed: () => window.isDestroyed(),
        isWindowMinimized: () => window.isMinimized(),
        restoreWindow: () => window.restore(),
        focusWindow: () => window.focus(),
        forwardProject: (path: string) => {
          if (!rendererLoaded || window.isDestroyed())
            throw new Error('Primary window is unavailable')
          const pending = pendingOpens.issue(window.webContents.id, path)
          window.webContents.send('project:pending-open', pending)
        },
        canShutdown: async () => {
          if (window.isDestroyed() || closeAllowed) return true
          const allowed = await requestDeparture()
          if (allowed) closeAllowed = true
          return allowed
        },
        shutdown: async () => {
          updates?.stop()
          await Promise.all([developmentEnvironment?.shutdown(), resources.shutdown()])
          await mediaRecovery.shutdown()
          await barrier.shutdown()
          if (!rendererFailed && closeAllowed) await controller.closeCleanSession()
          await diagnosticReports.dispose()
          await diagnosticLog.dispose()
          await appLogger.dispose()
        },
      }
    },
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
