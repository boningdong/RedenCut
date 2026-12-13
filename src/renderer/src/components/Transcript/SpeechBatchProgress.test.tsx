// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SpeechBatchProgress } from './SpeechBatchProgress'
import { useSpeechBatchStore } from '../../stores/speechBatch.store'
import { useLocaleStore } from '../../stores/locale.store'
beforeEach(() => {
  useSpeechBatchStore.getState().reset()
  useLocaleStore.setState({ resolvedLocale: 'en' })
})
afterEach(cleanup)
it('shows source and phase with actual stage progress and cancellation', () => {
  useSpeechBatchStore.getState().begin()
  useSpeechBatchStore.getState().update(
    { stage: 'aligning', percent: 35 },
    {
      phase: 'text',
      sourceIndex: 2,
      sourceCount: 3,
      audioSourceId: 'source' as never,
      displayName: 'Voice.wav',
    },
  )
  const cancel = vi.fn()
  render(
    <SpeechBatchProgress
      isGenerating
      status={{ stage: 'aligning', percent: 35 }}
      onCancel={cancel}
    />,
  )
  expect(screen.getByText('Transcript and alignment · 2 of 3')).toBeTruthy()
  expect(screen.getAllByRole('status')).toHaveLength(1)
  expect(screen.queryByText('Generating transcript…')).toBeNull()
  const details = screen.getByRole('button', { name: 'Details' })
  expect(details.getAttribute('aria-expanded')).toBe('false')
  expect(document.getElementById(details.getAttribute('aria-controls')!)?.hidden).toBe(true)
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('35')
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(cancel).toHaveBeenCalledOnce()
})
it('localizes retained cancellation and per-source failures', () => {
  useSpeechBatchStore.getState().finish({
    sourceCount: 2,
    completedCount: 1,
    reusedCount: 0,
    cancelled: true,
    failures: [
      {
        audioSourceId: 'source' as never,
        displayName: 'Voice.wav',
        phase: 'speakers',
        error: { reason: 'operation-failed' },
      },
    ],
  })
  render(<SpeechBatchProgress isGenerating={false} status={null} />)
  expect(screen.getByText('Analysis cancelled. Published text is retained.')).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toContain('1 of 2 sources processed')
  expect(screen.getByText(/Voice.wav: The operation could not be completed/)).toBeTruthy()
  act(() => useLocaleStore.setState({ resolvedLocale: 'zh-CN' }))
  expect(screen.getByText('分析已取消，已生成的文本会保留。')).toBeTruthy()
})

it('keeps a compact dismissible success with counts in collapsed details', () => {
  useSpeechBatchStore
    .getState()
    .finish({ sourceCount: 2, completedCount: 1, reusedCount: 1, cancelled: false, failures: [] })
  render(<SpeechBatchProgress isGenerating={false} status={null} />)
  expect(screen.getByText('Analysis complete')).toBeTruthy()
  expect(
    screen.getByRole('status').parentElement?.querySelector('svg[aria-hidden=true]'),
  ).toBeTruthy()
  const details = screen.getByRole('button', { name: 'Details' })
  expect(details.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(details)
  expect(document.getElementById(details.getAttribute('aria-controls')!)?.hidden).toBe(false)
  expect(screen.getByText(/1 completed, 1 reused/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss result' }))
  expect(screen.queryByRole('status')).toBeNull()
})

it('routes failure export to the app-owned Diagnostics page instead of opening another dialog', () => {
  useSpeechBatchStore.getState().finish({
    sourceCount: 1,
    completedCount: 0,
    reusedCount: 0,
    cancelled: false,
    failures: [
      {
        audioSourceId: 'source' as never,
        displayName: 'Voice.wav',
        phase: 'text',
        error: { reason: 'operation-failed', diagnosticId: 'failure-id' },
      },
    ],
  })
  HTMLDialogElement.prototype.showModal = vi.fn()
  HTMLDialogElement.prototype.close = vi.fn()
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: {
      diagnostics: { previewReport: vi.fn(() => new Promise(() => {})), releaseReport: vi.fn() },
    },
  })
  const open = vi.fn()
  render(<SpeechBatchProgress isGenerating={false} status={null} onOpenDiagnostics={open} />)
  expect(screen.getByRole('alert').textContent).toContain('0 of 1')
  fireEvent.click(screen.getByRole('button', { name: 'Review failed sources' }))
  fireEvent.click(screen.getByRole('button', { name: 'Export diagnostic report' }))
  expect(open).toHaveBeenCalledWith(['failure-id'])
  expect(document.querySelector('dialog')).toBeNull()
})

it('names the speaker-only job before the first progress event', () => {
  useSpeechBatchStore.getState().begin('speakers')
  render(<SpeechBatchProgress isGenerating status={null} textReady />)
  expect(screen.getByRole('progressbar', { name: 'Identifying speakers' })).toBeTruthy()
  expect(screen.queryByText('Generating transcript…')).toBeNull()
})
