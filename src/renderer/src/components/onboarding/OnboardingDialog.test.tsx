// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ResourceSnapshot } from '@shared/resources.types'
import { OnboardingDialog } from './OnboardingDialog'
import { useLocaleStore } from '../../stores/locale.store'
import { useResourcesStore } from '../../stores/resources.store'
const preferences = useLocaleStore.getState()
const resources = useResourcesStore.getState()
const audioOnly: ResourceSnapshot = { revision: 1, baseReady: false, resources: [] }
const development = {
  platform: 'linux',
  ready: false,
  ffmpeg: true,
  ffprobe: true,
  python: false,
  libraries: false,
  whisper: false,
  uv: false,
}
function enterPreparation() {
  render(<OnboardingDialog onStart={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  return screen.getByRole<HTMLButtonElement>('button', { name: 'Continue' })
}
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  useLocaleStore.setState({
    ...preferences,
    resolvedLocale: 'en',
    textEditingEnabled: false,
    setOnboardingDisposition: vi.fn(async () => {}),
  })
  useResourcesStore.setState({ ...resources, hydrate: vi.fn(async () => {}) })
})
afterEach(() => {
  cleanup()
  useLocaleStore.setState(preferences)
  useResourcesStore.setState(resources)
})
it('persists an explicit close as skipped without treating unmount as skipping', () => {
  const view = render(<OnboardingDialog onStart={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(useLocaleStore.getState().setOnboardingDisposition).toHaveBeenCalledWith('skipped')
  vi.mocked(useLocaleStore.getState().setOnboardingDisposition).mockClear()
  view.unmount()
  expect(useLocaleStore.getState().setOnboardingDisposition).not.toHaveBeenCalled()
})
it('completes only after a successful project transition, leaving cancellation reviewable', async () => {
  useResourcesStore.setState({ snapshot: audioOnly })
  const onStart = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  render(<OnboardingDialog onStart={onStart} />)
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  fireEvent.click(screen.getByRole('button', { name: /Start an empty project/ }))
  await waitFor(() => expect(onStart).toHaveBeenCalledWith('empty'))
  expect(useLocaleStore.getState().setOnboardingDisposition).not.toHaveBeenCalled()
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: /Start an empty project/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  )
  fireEvent.click(screen.getByRole('button', { name: /Start an empty project/ }))
  await waitFor(() =>
    expect(useLocaleStore.getState().setOnboardingDisposition).toHaveBeenCalledWith('completed'),
  )
})

it('keeps keyboard focus in the dialog through Continue and Back so Escape dismisses it', () => {
  useResourcesStore.setState({ snapshot: audioOnly })
  const next = enterPreparation()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
  fireEvent.click(next)
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
  fireEvent.click(screen.getByRole('button', { name: /Back/ }))
  const close = screen.getByRole('button', { name: 'Close' })
  expect(document.activeElement).toBe(close)
  fireEvent.keyDown(close, { key: 'Escape' })
  expect(useLocaleStore.getState().setOnboardingDisposition).toHaveBeenCalledWith('skipped')
})

it('keeps checks visible with collapsed details and blocks unknown audio readiness after failure', () => {
  const next = enterPreparation()
  fireEvent.click(screen.getByRole('button', { name: 'Text editing' }))
  expect(screen.getByText('Checking components…').getAttribute('role')).toBe('status')
  expect(next.disabled).toBe(true)
  act(() => useResourcesStore.setState({ error: true }))
  expect(screen.queryByText('Checking components…')).toBeNull()
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(next.disabled).toBe(true)
  act(() => useResourcesStore.setState({ error: false, reading: true, snapshot: audioOnly }))
  expect(screen.getByText('Checking components…')).toBeTruthy()
  expect(next.disabled).toBe(true)
  act(() => useResourcesStore.setState({ reading: false }))
  expect(screen.queryByText('Checking components…')).toBeNull()
  expect(next.disabled).toBe(false)
  act(() => useLocaleStore.setState({ textEditingEnabled: true }))
  expect(next.disabled).toBe(true)
})

it.each(['Close', 'Skip for now'])('allows %s during active development checks', (name) => {
  useResourcesStore.setState({
    snapshot: { ...audioOnly, development: { ...development, checking: ['libraries'] } },
  })
  const next = enterPreparation()
  expect(next.disabled).toBe(true)
  expect(screen.getByText('Checking components…')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name }))
  expect(useLocaleStore.getState().setOnboardingDisposition).toHaveBeenCalledWith('skipped')
})

it('clears stale managed model progress when the read rejects', () => {
  useResourcesStore.setState({
    snapshot: {
      ...audioOnly,
      development: {
        ...development,
        diarization: { id: 'speaker', revision: '1', path: 'models/speaker', status: 'checking' },
      },
    },
  })
  const next = enterPreparation()
  expect(screen.getByText('Checking components…')).toBeTruthy()
  expect(next.disabled).toBe(true)
  act(() => useResourcesStore.setState({ error: true }))
  expect(screen.queryByText('Checking components…')).toBeNull()
  expect(screen.getByRole('alert')).toBeTruthy()
})

it('distinguishes download from verification and retains cancellation and recovery', () => {
  const row = {
    id: 'whisper',
    capability: 'transcription' as const,
    downloadedBytes: 30,
    totalBytes: 100,
  }
  const cancel = vi.fn()
  useLocaleStore.setState({ textEditingEnabled: true })
  useResourcesStore.setState({
    cancel,
    pending: true,
    snapshot: { ...audioOnly, resources: [{ ...row, status: 'downloading' }] },
  })
  const next = enterPreparation()
  expect(screen.queryByText('Checking components…')).toBeNull()
  expect(next.disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Cancel download for Whisper Small' }))
  expect(cancel).toHaveBeenCalledOnce()
  act(() =>
    useResourcesStore.setState({
      pending: false,
      snapshot: { ...audioOnly, resources: [{ ...row, status: 'verifying' }] },
    }),
  )
  expect(screen.getByText('Checking components…')).toBeTruthy()
  act(() =>
    useResourcesStore.setState({
      snapshot: {
        ...audioOnly,
        resources: [{ ...row, status: 'failed', error: 'integrity-failed' }],
      },
    }),
  )
  expect(screen.queryByText('Checking components…')).toBeNull()
  expect(screen.getByRole('button', { name: 'Continue download for Whisper Small' })).toBeTruthy()
  expect(next.disabled).toBe(true)
})
