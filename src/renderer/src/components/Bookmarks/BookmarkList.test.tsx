// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_BOOKMARK_COLOR } from '@shared/ProjectTypes'
import { setAudioPlayerInstance } from '@shared/PlayerTypes'
import { useTimelineStore } from '../../stores/TimelineStore'
import { BookmarkManager, RulerBookmarks } from './BookmarkList'

vi.mock('../Waveform/UseAnchoredPopover', () => ({ useAnchoredPopover: () => ({}) }))

beforeEach(() => useTimelineStore.getState().reset())
afterEach(() => {
  cleanup()
  setAudioPlayerInstance(null)
})

function openManager() {
  render(<BookmarkManager />)
  fireEvent.click(screen.getByRole('button', { name: 'Bookmarks' }))
  return screen.getByRole('dialog', { name: 'Bookmarks' })
}

it('keeps removal separate from seeking and can undo across the empty state', async () => {
  const seekTo = vi.fn()
  setAudioPlayerInstance({ seekTo } as never)
  useTimelineStore.getState().loadFromProject(
    [],
    [],
    [
      { id: 'first', time: 2, color: '#cb7e96', label: 'First', description: 'An original note' },
      { id: 'second', time: 3, color: DEFAULT_BOOKMARK_COLOR },
    ],
  )
  const manager = openManager()
  const firstRemove = within(manager).getByRole('button', { name: 'Remove First' })
  const secondRemove = within(manager).getByRole('button', { name: 'Remove Bookmark' })
  firstRemove.focus()
  fireEvent.click(firstRemove)
  expect(document.activeElement).toBe(secondRemove)
  fireEvent.click(secondRemove)
  expect(document.activeElement).toBe(within(manager).getByRole('heading', { name: 'Bookmarks' }))
  expect(useTimelineStore.getState().timelineBookmarks).toHaveLength(0)
  expect(seekTo).not.toHaveBeenCalled()
  await act(() => useTimelineStore.getState().undo())
  expect(within(manager).getByRole('button', { name: 'Remove Bookmark' })).toBeTruthy()
  expect(within(manager).queryByRole('button', { name: 'Remove First' })).toBeNull()
  await act(() => useTimelineStore.getState().undo())
  expect(useTimelineStore.getState().timelineBookmarks[0]).toMatchObject({
    id: 'first',
    color: '#cb7e96',
    description: 'An original note',
  })
})

it('uses the same fallback but omits direct removal in the ruler collision chooser', () => {
  render(
    <RulerBookmarks
      items={[
        { id: 'first', kind: 'timeline', time: 2, color: DEFAULT_BOOKMARK_COLOR },
        { id: 'second', kind: 'timeline', time: 2, color: DEFAULT_BOOKMARK_COLOR },
      ]}
      pixelsPerSecond={100}
      contentWidth={500}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Bookmarks near 0:02.00' }))
  const chooser = screen.getByRole('dialog')
  expect(
    within(chooser).getAllByRole('button', { name: /^Bookmark · Timeline bookmark/ }),
  ).toHaveLength(2)
  expect(within(chooser).queryByRole('button', { name: /^Remove/ })).toBeNull()
})

it('presents six swatches and preserves an existing custom fill during a text-only edit', () => {
  useTimelineStore.getState().loadFromProject([], [], [{ id: 'custom', time: 2, color: '#aB45D7' }])
  const manager = openManager()
  const edit = () => {
    fireEvent.contextMenu(within(manager).getByRole('button', { name: /Timeline bookmark/ }))
    for (const item of screen.getAllByRole('menuitem')) {
      expect(item.querySelector('svg')).toBeTruthy()
      expect(item.querySelector('kbd')).toBeNull()
    }
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit bookmark' }))
    return screen.getByRole('dialog', { name: 'Edit bookmark' })
  }
  const editor = edit()
  const label = within(editor).getByRole<HTMLInputElement>('textbox', { name: 'Label' })
  expect(label.value).toBe('')
  expect(label.placeholder).toBe('Bookmark')
  const palette = within(editor).getByRole('group', { name: 'Color' })
  expect(
    within(palette)
      .getAllByRole('button')
      .map((swatch) => swatch.getAttribute('aria-label')),
  ).toEqual(['Lavender', 'Rose', 'Amber', 'Green', 'Teal', 'Blue'])
  expect(within(palette).queryByRole('button', { pressed: true })).toBeNull()
  fireEvent.change(label, { target: { value: 'b' } })
  fireEvent.click(within(editor).getByRole('button', { name: 'Save' }))
  expect(useTimelineStore.getState().timelineBookmarks).toMatchObject([
    { label: 'b', color: '#aB45D7' },
  ])

  const reopened = edit()
  fireEvent.click(within(reopened).getByRole('button', { name: 'Teal' }))
  fireEvent.click(within(reopened).getByRole('button', { name: 'Save' }))
  expect(useTimelineStore.getState().timelineBookmarks).toMatchObject([{ color: '#61aeb1' }])
})
