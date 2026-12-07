import { ipcMain, shell } from 'electron'
import {
  DroppedThemeFilesSchema,
  ThemeChannels,
  ThemePaneBoundsSchema,
} from '../../shared/themes/ThemeTypes'
import type { AppPreferencesStore } from '../preferences/AppPreferencesStore'
import type { NativeThemeDrops } from '../preferences/NativeThemeDrops'
import type { ThemeCatalog } from '../preferences/ThemeCatalog'
import { toIpcResult } from './ipcResult'

export function registerThemeIpc(
  preferences: AppPreferencesStore,
  catalog: ThemeCatalog,
  nativeDrops: NativeThemeDrops,
  reportError: (error: unknown) => void,
): void {
  ipcMain.handle(ThemeChannels.Refresh, () =>
    toIpcResult(() => preferences.refreshThemes(), reportError),
  )
  ipcMain.handle(ThemeChannels.OpenFolder, () =>
    toIpcResult(() => catalog.openFolder((path) => shell.openPath(path)), reportError),
  )
  ipcMain.handle(ThemeChannels.Install, (_event, input: unknown) =>
    toIpcResult(() => preferences.installThemes(DroppedThemeFilesSchema.parse(input)), reportError),
  )
  ipcMain.on(ThemeChannels.Pane, (event, input: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame) return
    const parsed = ThemePaneBoundsSchema.safeParse(input)
    if (parsed.success) nativeDrops.setPane(event.sender, parsed.data)
  })
}
