// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TrackSchema } from '@shared/ProjectTypes'
import { frame } from '@shared/ClipTime'
import { useTimelineStore } from '../../stores/TimelineStore'
import { EditsButton } from './Edits'
import * as actions from './ReviewActions'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useTimelineStore.getState().reset()
})

it('retains focus and renders actions only for the changed row through review and undo', async () => {
  const timeline = useTimelineStore.getState
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 100, 200, 100),
  )
  const track = TrackSchema.parse({
    id: 'track',
    name: 'Host',
    clips: [
      {
        id: 'clip',
        trackId: 'track',
        audioSourceId: '550e8400-e29b-41d4-a716-446655440000',
        sourceStart: 0,
        sourceEnd: 12,
        outputStart: 0,
      },
    ],
  })
  timeline().loadFromProject([], [track])
  timeline().applyPauses(
    timeline().tracks,
    [1, 4, 7].map((t) => ({ start: frame(t), end: frame(t + 1) })),
  )
  const renderActions = vi.spyOn(actions, 'ReviewActions')
  const { rerender } = render(<EditsButton />)
  fireEvent.click(screen.getByRole('button', { name: 'Edits' }))
  const toggle = screen.getAllByRole('button', { name: 'Deactivate' })[1]
  toggle.focus()
  expect(renderActions).toHaveBeenCalledTimes(3)
  renderActions.mockClear()
  rerender(<EditsButton />)
  expect(renderActions).not.toHaveBeenCalled()
  fireEvent.click(toggle)
  expect(renderActions).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Activate' })).toBe(toggle)
  expect(document.activeElement).toBe(toggle)
  await act(async () => {
    await timeline().undo()
  })
  expect(renderActions).toHaveBeenCalledTimes(2)
  expect(screen.getAllByRole('button', { name: 'Deactivate' })[1]).toBe(toggle)
})
