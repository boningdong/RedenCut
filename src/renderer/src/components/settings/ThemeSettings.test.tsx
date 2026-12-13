// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { DroppedThemeFile } from '@shared/themes/ThemeTypes'
import { ThemeSettings } from './ThemeSettings'
import { useThemeResultStore } from '../../stores/ThemeResultStore'
import { useLocaleStore } from '../../stores/locale.store'
import { LocaleNotice } from '../LocaleNotice'
import { useThemeStore } from '../../stores/theme.store'

afterEach(() => {
  cleanup()
  useLocaleStore.setState(useLocaleStore.getInitialState())
  useThemeStore.getState().setTheme(useThemeStore.getInitialState().theme)
  useThemeResultStore.getState().dismiss()
  useThemeResultStore.setState({ folderAction: null, pendingInstalls: 0 })
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('keeps Dark active on failed Light save and clears the localized notice on retry', async () => {
  const setTheme = vi
    .fn()
    .mockRejectedValueOnce(new Error('write failed'))
    .mockResolvedValueOnce({
      ...useLocaleStore.getInitialState(),
      themeId: 'light',
      resolvedLocale: 'zh-CN',
      revision: 1,
    })
  vi.stubGlobal('electronAPI', {
    themeFiles: { publishPane: vi.fn(), onNativeHover: () => () => {} },
    appPreferences: { setTheme },
  })
  render(
    <>
      <ThemeSettings heading={<h2>Theme</h2>} />
      <LocaleNotice />
    </>,
  )
  const light = screen.getByRole('button', { name: 'Light' })
  await act(async () => {
    fireEvent.click(light)
  })
  expect(screen.getByRole('alert').textContent).toBe('Theme could not be saved. Please try again.')
  expect(screen.getByRole('button', { name: 'Dark', pressed: true })).toBeTruthy()
  expect(light.getAttribute('aria-pressed')).toBe('false')
  act(() => useLocaleStore.setState({ resolvedLocale: 'zh-CN' }))
  expect(screen.getByRole('alert').textContent).toBe('无法保存主题设置。请重试。')
  await act(async () => {
    fireEvent.click(light)
  })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(light.getAttribute('aria-pressed')).toBe('true')
})

it('attributes a failed fallback save to Theme within its single result', () => {
  renderOpenFolder(vi.fn())
  act(() =>
    useThemeResultStore.setState({
      result: {
        key: 1,
        message: {
          kind: 'refresh',
          id: 1,
          scanFailed: false,
          issues: [],
          warnings: [],
          fallback: { id: 'missing-theme', base: 'dark', reason: 'missing', saveFailed: true },
        },
      },
    }),
  )
  expect(screen.getByRole('status').textContent).toContain('Theme could not be saved.')
  act(() => useLocaleStore.setState({ resolvedLocale: 'zh-CN' }))
  expect(screen.getByRole('status').textContent).toContain('无法保存主题设置。')
})

function renderOpenFolder(openFolder: () => Promise<void>) {
  const refresh = vi.fn()
  vi.stubGlobal('electronAPI', {
    themeFiles: { publishPane: vi.fn(), onNativeHover: () => () => {}, openFolder, refresh },
  })
  const { container } = render(<ThemeSettings heading={<h2>Theme</h2>} />)
  const button = screen.getByRole('button', { name: 'Open Themes Folder' })
  button.focus()
  return { button, refresh, container }
}

it('opens the folder silently while retaining the busy guard and the current result deadline', async () => {
  vi.useFakeTimers()
  let resolveOpen!: () => void
  const openFolder = vi.fn(() => new Promise<void>((resolve) => (resolveOpen = resolve)))
  const { button, refresh, container } = renderOpenFolder(openFolder)

  act(() =>
    useThemeResultStore
      .getState()
      .receive({ kind: 'refresh', id: 1, scanFailed: false, warnings: [], issues: [] }),
  )
  const previousResult = screen.getByRole('status')
  await act(async () => {
    vi.advanceTimersByTime(3_000)
  })
  fireEvent.click(button)
  expect(container.querySelector('.theme-progress')).toBeNull()
  expect(screen.getByRole('status')).toBe(previousResult)
  expect(button.getAttribute('aria-disabled')).toBe('true')
  expect(document.activeElement).toBe(button)
  fireEvent.click(button)
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(openFolder).toHaveBeenCalledOnce()
  expect(refresh).not.toHaveBeenCalled()

  await act(async () => resolveOpen())
  expect(button.getAttribute('aria-disabled')).toBe('false')
  expect(document.activeElement).toBe(button)
  expect(screen.getByRole('status')).toBe(previousResult)
  await act(async () => {
    vi.advanceTimersByTime(999)
  })
  expect(screen.getByRole('status')).toBe(previousResult)
  await act(async () => {
    vi.advanceTimersByTime(1)
  })
  expect(screen.queryByRole('status')).toBeNull()

  openFolder.mockResolvedValueOnce(undefined)
  await act(async () => {
    fireEvent.click(button)
  })
  expect(screen.queryByRole('status')).toBeNull()
})

it('keeps a failed folder open visible until dismissed', async () => {
  vi.useFakeTimers()
  let rejectOpen!: (error: Error) => void
  const { button } = renderOpenFolder(() => new Promise<void>((_, reject) => (rejectOpen = reject)))
  fireEvent.click(button)
  await act(async () => {
    vi.advanceTimersByTime(10_001)
  })
  expect(screen.queryByRole('status')).toBeNull()
  expect(button.getAttribute('aria-disabled')).toBe('true')
  await act(async () => rejectOpen(new Error('Could not open folder')))
  expect(button.getAttribute('aria-disabled')).toBe('false')
  expect(document.activeElement).toBe(button)
  expect(screen.getByRole('status').textContent).toBe('Could not open the themes folder.')
  expect(screen.getByRole('button', { name: 'Dismiss result' })).toBeTruthy()
  await act(async () => {
    vi.advanceTimersByTime(9_999)
  })
  expect(screen.getByRole('status').textContent).toBe('Could not open the themes folder.')
  await act(async () => {
    vi.advanceTimersByTime(1)
  })
  expect(screen.getByRole('status').textContent).toBe('Could not open the themes folder.')
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss result' }))
  expect(screen.queryByRole('status')).toBeNull()
})

it('admits a file drop during Refresh and guards the temporarily unavailable footer actions', async () => {
  let finishRefresh!: () => void
  const refresh = vi.fn(() => new Promise<void>((resolve) => (finishRefresh = resolve)))
  let finishInstall!: () => void
  const install = vi.fn<(files: DroppedThemeFile[]) => Promise<void>>(
    () => new Promise<void>((resolve) => (finishInstall = resolve)),
  )
  const openFolder = vi.fn()
  vi.stubGlobal('electronAPI', {
    themeFiles: {
      publishPane: vi.fn(),
      onNativeHover: () => () => {},
      refresh,
      openFolder,
      install,
    },
  })
  render(<ThemeSettings heading={<h2>Theme</h2>} />)
  const pane = screen.getByRole('region', { name: /^Theme$/ })
  const refreshButton = screen.getByRole('button', { name: 'Refresh' })
  const folderButton = screen.getByRole('button', { name: 'Open Themes Folder' })
  refreshButton.focus()
  fireEvent.click(refreshButton)
  expect(screen.getByText('Refreshing theme files…')).toBeTruthy()
  expect(refreshButton.getAttribute('aria-disabled')).toBe('true')
  expect(document.activeElement).toBe(refreshButton)
  fireEvent.click(refreshButton)
  fireEvent.click(folderButton)
  expect(refresh).toHaveBeenCalledOnce()
  expect(openFolder).not.toHaveBeenCalled()

  const bytes = new TextEncoder().encode(
    JSON.stringify({ version: 1, id: 'test-theme', name: 'Test Theme', base: 'light', colors: {} }),
  )
  const file = {
    name: 'test-theme.theme.json',
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.buffer,
  }
  const dataTransfer = { types: ['Files'], files: [file], dropEffect: 'none' }
  fireEvent.dragOver(pane, { dataTransfer })
  expect(dataTransfer.dropEffect).toBe('copy')
  expect(screen.getByText('Drop theme files to install')).toBeTruthy()
  await act(async () => {
    fireEvent.drop(pane, { dataTransfer })
  })
  expect(install).toHaveBeenCalledOnce()
  const [[installed]] = install.mock.calls[0]
  expect(installed.name).toBe(file.name)
  expect(Array.from(installed.bytes!)).toEqual(Array.from(bytes))
  expect(screen.queryByText('Drop theme files to install')).toBeNull()
  expect(screen.getByText('Installing theme files…')).toBeTruthy()
  await act(async () => finishRefresh())
  expect(screen.getByText('Installing theme files…')).toBeTruthy()
  expect(refreshButton.getAttribute('aria-disabled')).toBe('true')
  await act(async () => finishInstall())
  expect(refreshButton.getAttribute('aria-disabled')).toBe('false')
})
