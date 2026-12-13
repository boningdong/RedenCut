import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ template: [] as unknown[], setApplicationMenu: vi.fn() }))
vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: (template: unknown[]) => {
      mocks.template = template
      return template
    },
    setApplicationMenu: mocks.setApplicationMenu,
  },
}))
import { installProjectMenu } from './ProjectMenu'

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
