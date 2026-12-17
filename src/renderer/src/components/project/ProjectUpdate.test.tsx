// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { UpdateSnapshot } from '@shared/UpdateTypes'
import { useKeyboardShortcuts } from '../../hooks/useKeyboardShortcuts'
import { useTimelineStore } from '../../stores/TimelineStore'
import { ProjectUpdate } from './ProjectUpdate'

function Editor() {
  useKeyboardShortcuts()
  return <button>Editor</button>
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useTimelineStore.setState(useTimelineStore.getInitialState(), true)
})

const escape = () => fireEvent.keyDown(document.activeElement!, { key: 'Escape', code: 'Escape' })

async function startup() {
  let publish: (state: UpdateSnapshot) => void
  const offer: UpdateSnapshot = {
    revision: 1,
    phase: 'available',
    notice: 'details',
    current: '1.0.0',
    target: { version: '1.1.0', highlights: { en: [], 'zh-CN': [] } },
    progress: 0,
  }
  let revision = offer.revision
  let resolveRead!: (snapshot: UpdateSnapshot) => void
  const initialRead = new Promise<UpdateSnapshot>((resolve) => {
    resolveRead = resolve
  })
  const action = vi.fn(async () => publish({ ...offer, revision: ++revision, notice: null }))
  vi.stubGlobal('electronAPI', {
    updates: {
      read: () => initialRead,
      onChange: (handler: typeof publish) => {
        publish = handler
        return () => {}
      },
      action,
    },
  })
  render(<ProjectUpdate blocked={false} />)
  // Flush the notice's Escape listener effect before sending keyboard input.
  await act(async () => resolveRead({ ...offer }))
  const notes = screen.getByText('View full release notes on GitHub')
  return { action, notes, reopen: () => act(() => publish({ ...offer, revision: ++revision })) }
}

it.each([true, false])(
  'isolates startup and reopened Escape (editor mounted first: %s)',
  async (first) => {
    if (first) render(<Editor />)
    const { action, notes, reopen } = await startup()
    if (!first) render(<Editor />)
    useTimelineStore.setState({ selectedClipIds: ['clip'], selectedClipId: 'clip' })
    notes.focus()
    escape()
    expect(action).toHaveBeenCalledExactlyOnceWith('dismiss', '1.1.0')
    expect(screen.queryByRole('region')).toBeNull()
    expect(document.activeElement).toBe(screen.getByText('Update'))
    expect(useTimelineStore.getState().selectedClipIds).toEqual(['clip'])
    const editor = screen.getByText('Editor')
    editor.focus()
    reopen()
    expect(screen.getByRole('region')).toBeTruthy()
    escape()
    expect(action).toHaveBeenCalledTimes(2)
    expect(document.activeElement).toBe(editor)
    expect(useTimelineStore.getState().selectedClipIds).toEqual(['clip'])
    escape()
    expect(useTimelineStore.getState().selectedClipIds).toEqual([])
  },
)

it('yields to active gestures, dialogs and menus', async () => {
  const { action, notes } = await startup()
  notes.focus()
  window.addEventListener('keydown', (event) => event.preventDefault(), {
    capture: true,
    once: true,
  })
  escape()
  for (const role of ['dialog', 'menu']) {
    const overlay = render(<div role={role} />)
    escape()
    overlay.unmount()
  }
  expect(action).not.toHaveBeenCalled()
  escape()
  expect(action).toHaveBeenCalledOnce()
})
