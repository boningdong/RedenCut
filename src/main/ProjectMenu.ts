import { ipcMain, type BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import { PROJECT_MENU_READY, projectCommands, type ProjectCommand } from '../shared/ProjectCommands'
import type { Locale } from '../shared/i18n/locale.types'
import { createTranslator } from '../shared/i18n/createTranslator'

export function installProjectMenu(
  locale: Locale,
  dispatch: (command: ProjectCommand) => void,
  openRecentDiagnostic?: () => void,
  ready = true,
  checkUpdates?: () => void,
): void {
  const t = createTranslator(locale).getFixedT(locale)
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [macMenu(t('updates.check'), checkUpdates)] : []),
    {
      label: t('app.fileMenu'),
      submenu: [
        ...projectCommands.flatMap<MenuItemConstructorOptions>(({ id, label, key }) => [
          ...(id === 'save' || id === 'close' ? [{ type: 'separator' as const }] : []),
          {
            enabled: ready,
            label: t(label),
            accelerator: `CmdOrCtrl+${key}`,
            click: () => {
              if (ready) dispatch(id)
            },
          },
        ]),
        ...(process.platform !== 'darwin' ? [{ role: 'quit' as const }] : []),
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    {
      label: locale === 'zh-CN' ? '帮助' : 'Help',
      submenu: [{ label: t('diagnostics.recent'), click: () => openRecentDiagnostic?.() }],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function macMenu(label: string, check?: () => void): MenuItemConstructorOptions {
  if (!check) return { role: 'appMenu' }
  return {
    role: 'appMenu',
    submenu: [
      { role: 'about' },
      { label, click: check },
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit' },
    ],
  }
}

/** One readiness listener follows the active editor. A rebuilt menu cannot revive stale commands. */
export function registerProjectMenu(
  editor: BrowserWindow,
  locale: () => Locale,
  dispatch: (command: ProjectCommand) => void,
  diagnostics: () => void,
  checkUpdates?: () => void,
) {
  let owner = editor
  let ready = false
  function refresh() {
    const window = owner
    installProjectMenu(
      locale(),
      (command) => {
        if (ready && owner === window && !window.isDestroyed()) dispatch(command)
      },
      diagnostics,
      ready,
      checkUpdates,
    )
  }
  ipcMain.on(PROJECT_MENU_READY, (event, value: unknown) => {
    if (
      typeof value !== 'boolean' ||
      owner.isDestroyed() ||
      event.sender !== owner.webContents ||
      !event.senderFrame ||
      event.senderFrame !== owner.webContents.mainFrame ||
      ready === value
    )
      return
    ready = value
    refresh()
  })
  refresh()
  return {
    refresh,
    replace(next: BrowserWindow) {
      owner = next
      ready = false
      refresh()
    },
  }
}
