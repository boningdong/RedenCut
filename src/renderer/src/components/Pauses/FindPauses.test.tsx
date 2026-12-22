// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { RendererSession } from '@shared/session.types'
import { useEditorStore } from '../../stores/editor.store'
import { useTimelineStore } from '../../stores/TimelineStore'
import { FindPauses } from './FindPauses'

const workers: ScanWorker[] = []
class ScanWorker {
  constructor() {
    workers.push(this)
  }
  postMessage = vi.fn()
  terminate = vi.fn()
  onmessage: ((event: { data: unknown }) => void) | null = null
}
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  workers.length = 0
  useEditorStore.getState().reset()
  useTimelineStore.getState().reset()
})

it('keeps the range while filtering and discards obsolete scans and failed reads', () => {
  vi.stubGlobal('Worker', ScanWorker)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 100, 200, 100),
  )
  const selection = { origin: 'timeline' as const, trackId: 'a', start: 0, end: 3 }
  useEditorStore.setState({
    session: { workspaceToken: 'one', sources: [] } as unknown as RendererSession,
    selection,
  })
  render(<FindPauses disabled={false} />)
  fireEvent.click(screen.getByRole('button', { name: 'Find long pauses' }))
  const apply = screen.getByRole('button', { name: 'Scan & apply' }) as HTMLButtonElement
  const data = {
    runs: [
      { start: 48000, end: 120000 },
      { start: 192000, end: 288000 },
    ],
    peaks: new Float32Array(600),
  }
  act(() => workers[0].onmessage?.({ data }))
  expect(screen.getByText('1 pause · 1.20 s shorter')).toBeTruthy()
  fireEvent.click(screen.getByText('Entire episode'))
  expect(screen.getByText('2 pauses · 2.90 s shorter')).toBeTruthy()
  expect(useEditorStore.getState().selection).toBe(selection)
  expect(workers.length).toBe(1)
  act(() => useTimelineStore.setState({ tracks: [] }))
  expect(apply.disabled).toBe(true)
  expect(workers[0].onmessage).toBeNull()
  act(() => workers[1].onmessage?.({ data: null }))
  expect(screen.getByText(/Could not read audio/)).toBeTruthy()
  expect(apply.disabled).toBe(true)
  act(() => useEditorStore.setState({ session: null }))
  expect(workers[1].onmessage).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(useTimelineStore.getState().undoStack).toHaveLength(0)
})
