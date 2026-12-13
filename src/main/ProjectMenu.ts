import { Menu, type MenuItemConstructorOptions } from 'electron'
import { projectCommands, type ProjectCommand } from '../shared/ProjectCommands'
import type { Locale } from '../shared/i18n/locale.types'
import { createTranslator } from '../shared/i18n/createTranslator'

export function installProjectMenu(
  locale: Locale,
  dispatch: (command: ProjectCommand) => void,
  openRecentDiagnostic?: () => void,
  ready = true,
): void {
  const t = createTranslator(locale).getFixedT(locale)
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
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
