// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { DroppedThemeFile } from '@shared/themes/ThemeTypes'
import { ThemeSettings } from './ThemeSettings'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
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
