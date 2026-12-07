import { afterEach, expect, test, vi } from 'vitest'
import type { ThemeFileResult } from '@shared/themes/ThemeTypes'
import { createThemeResultStore } from './ThemeResultStore'

const message: ThemeFileResult = {
  id: 1,
  kind: 'refresh',
  issues: [],
  warnings: [],
  scanFailed: false,
}
afterEach(() => vi.useRealTimers())

test('expires exactly 10 seconds after the latest distinct terminal result', () => {
  vi.useFakeTimers()
  const store = createThemeResultStore()
  store.getState().receive(message)
  vi.advanceTimersByTime(9_999)
  expect(store.getState().result?.message).toEqual(message)
  store.getState().receive(message) // Duplicate IPC response and broadcast.
  vi.advanceTimersByTime(1)
  expect(store.getState().result).toBeNull()
  store.getState().receive(message)
  expect(store.getState().result).toBeNull()

  store.getState().receive({ ...message, id: 2 })
  vi.advanceTimersByTime(9_999)
  store.getState().receive({ ...message, id: 3 })
  store.getState().receive({ ...message, id: 2 })
  vi.advanceTimersByTime(9_999)
  expect(store.getState().result?.message).toEqual({ ...message, id: 3 })
  vi.advanceTimersByTime(1)
  expect(store.getState().result).toBeNull()
})

test('does not apply a terminal deadline to in-flight refresh or admitted drops', () => {
  vi.useFakeTimers()
  const store = createThemeResultStore()
  store.getState().receive(message)
  expect(store.getState().begin('refresh')).toBe(true)
  expect(store.getState().begin('refresh')).toBe(false)
  expect(store.getState().begin('install')).toBe(true)
  vi.advanceTimersByTime(10_001)
  expect(store.getState()).toMatchObject({
    result: null,
    folderAction: 'refresh',
    pendingInstalls: 1,
  })
  store.getState().end('refresh')
  expect(store.getState().pendingInstalls).toBe(1)
  store.getState().end('install')
  expect(store.getState()).toMatchObject({ folderAction: null, pendingInstalls: 0 })
})
