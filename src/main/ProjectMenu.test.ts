import type { BrowserWindow } from 'electron'
import { PROJECT_MENU_READY } from '../shared/ProjectCommands'
import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ template: [] as unknown[], setApplicationMenu: vi.fn() }))
vi.mock('electron', async () => ({
  ipcMain: new (await import('node:events')).EventEmitter(),
  Menu: {
    buildFromTemplate: (template: unknown[]) => {
      mocks.template = template
      return template
    },
    setApplicationMenu: mocks.setApplicationMenu,
  },
}))
import { ipcMain } from 'electron'
import { registerProjectMenu, installProjectMenu } from './ProjectMenu'

it('keeps the macOS update command and native roles across live language changes', () => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
  try {
    let locale: 'en' | 'zh-CN' = 'en'
    const check = vi.fn()
    const editor = { isDestroyed: () => false } as BrowserWindow
    const menu = registerProjectMenu(editor, () => locale, vi.fn(), vi.fn(), check)
    for (const [language, expected] of [
      ['en', 'Check for Updates…'],
      ['zh-CN', '检查更新…'],
      ['en', 'Check for Updates…'],
    ] as const) {
      locale = language
      menu.refresh()
      const app = mocks.template[0] as {
        role: string
        submenu: Array<{ role?: string; label?: string; click(): void }>
      }
      expect(app.role).toBe('appMenu')
      expect(app.submenu.map((item) => item.role).filter(Boolean)).toEqual([
        'about',
        'services',
        'hide',
        'hideOthers',
        'unhide',
        'quit',
      ])
      const commands = app.submenu.filter((item) => item.label)
      expect(commands.map((item) => item.label)).toEqual([expected])
      commands[0].click()
      expect(check).toHaveBeenCalledOnce()
      check.mockClear()
    }
  } finally {
    vi.unstubAllGlobals()
  }
})

it('places diagnostic collection under localized Help', () => {
  const open = vi.fn()
  installProjectMenu('zh-CN', vi.fn(), open)
  const help = mocks.template.find((item) => (item as { label?: string }).label === '帮助') as {
    submenu: Array<{ label: string; click: () => void }>
  }
  expect(help.submenu[0].label).toBe('收集诊断信息…')
  help.submenu[0].click()
  expect(open).toHaveBeenCalledOnce()
})

it('disables all File commands while blocked, including after menu rebuild', () => {
  const dispatch = vi.fn()
  installProjectMenu('en', dispatch, undefined, false)
  const file = mocks.template.find((item) => (item as { label?: string }).label === 'File') as {
    submenu: Array<{ accelerator?: string; enabled: boolean; click(): void }>
  }
  const commands = file.submenu.filter((row) => row.accelerator)
  expect(commands).toHaveLength(5)
  for (const row of commands) {
    expect(row.enabled).toBe(false)
    row.click()
  }
  expect(dispatch).not.toHaveBeenCalled()
})

it('admits readiness only from the active main frame and keeps it across locale changes but not editor replacement', () => {
  const editor = () =>
    ({ isDestroyed: () => false, webContents: { mainFrame: {} } }) as unknown as BrowserWindow
  const first = editor(),
    next = editor(),
    dispatch = vi.fn()
  let locale: 'en' | 'zh-CN' = 'en'
  const menu = registerProjectMenu(first, () => locale, dispatch, vi.fn())
  function send(
    window: BrowserWindow,
    value: unknown,
    frame: unknown = window.webContents.mainFrame,
  ) {
    ipcMain.emit(PROJECT_MENU_READY, { sender: window.webContents, senderFrame: frame }, value)
  }
  function commands(label = 'File') {
    const file = mocks.template.find((item) => (item as { label?: string }).label === label) as {
      submenu: Array<{ accelerator?: string; enabled: boolean; click(): void }>
    }
    return file.submenu.filter((row) => row.accelerator)
  }
  send(next, true)
  send(first, true, {})
  send(first, 'true')
  expect(commands().map((row) => row.enabled)).toEqual(Array(5).fill(false))
  send(first, true)
  const old = commands()[0]
  expect(old.enabled).toBe(true)
  send(first, false)
  locale = 'zh-CN'
  menu.refresh()
  expect(commands('文件').every((row) => !row.enabled)).toBe(true)
  old.click()
  send(first, true)
  commands('文件')[0].click()
  expect(dispatch).toHaveBeenCalledExactlyOnceWith('new')
  menu.replace(next)
  send(first, true)
  expect(commands('文件')[0].enabled).toBe(false)
  send(next, true)
  old.click()
  expect(dispatch).toHaveBeenCalledOnce()
  expect(commands('文件')[0].enabled).toBe(true)
})
