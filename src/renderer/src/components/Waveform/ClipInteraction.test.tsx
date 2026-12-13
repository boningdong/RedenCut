// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as playerRegistry from '@shared/PlayerTypes'
import { usePlaybackStore } from '../../stores/PlaybackStore'
import { useTimelineClipboardStore } from '../../stores/TimelineClipboardStore'
import { WaveformView } from './WaveformView'
import { useTimelineStore } from '../../stores/TimelineStore'
import { useEditorStore } from '../../stores/editor.store'
import { useTranscriptStore } from '../../stores/transcript.store'
import type { RendererAudioSource } from '@shared/session.types'

vi.mock('./CanvasWaveform', () => ({ CanvasWaveform: () => null }))
const source: RendererAudioSource = {
  id: '00000000-0000-4000-8000-000000000001' as RendererAudioSource['id'],
  displayName: 'Dialogue',
  metadata: { durationSeconds: 20, sampleRate: 48000, channels: 1, codec: 'wav', bitrateKbps: 768 },
  cache: {
    audioSourceId: '00000000-0000-4000-8000-000000000001' as RendererAudioSource['id'],
    sampleRate: 48000,
    channels: 1,
    frameCount: 960000,
    waveformLevels: [],
  },
}
function setup() {
  const clip = {
    id: 'a',
    trackId: 'one',
    audioSourceId: source.id,
    sourceStart: 0,
    sourceEnd: 5,
    outputStart: 0,
    gain: 1,
    muted: false,
    effects: [],
  }
  useTimelineStore.getState().loadFromProject(
    [source],
    ['one', 'two'].map((id, index) => ({
      id,
      name: id,
      clips: index ? [] : [clip],
      volume: 1,
      muted: false,
      solo: false,
      color: '#508080',
      effects: [],
    })),
  )
  const view = render(
    <WaveformView duration={20} providersBySource={new Map()} onAddTrack={() => {}} />,
  )
  return { ...view, clip: view.container.querySelector('[data-clip-id="a"]')! }
}
beforeEach(() => {
  useTimelineClipboardStore.getState().clear()
  usePlaybackStore.getState().reset()
  useEditorStore.getState().reset()
  useTranscriptStore.getState().setSelectedTranscriptUnitIds(new Set())
  useTimelineStore.getState().reset()
  vi.stubGlobal('PointerEvent', MouseEvent)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  HTMLElement.prototype.setPointerCapture = vi.fn()
  HTMLElement.prototype.releasePointerCapture = vi.fn()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const laneIndex = ['one', 'two', 'three'].indexOf(this.dataset.lane ?? '')
    const top = laneIndex < 0 ? 0 : 28 + laneIndex * 64
    return {
      left: 0,
      right: 800,
      top,
      bottom: top + 64,
      width: 800,
      height: 64,
      x: 0,
      y: top,
      toJSON() {},
    }
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
it('previews the destination lane then commits a cross-track move once', () => {
  const { container, clip } = setup()
  fireEvent.pointerDown(clip, { button: 0, clientX: 40, clientY: 50 })
  fireEvent.pointerMove(clip, { clientX: 120, clientY: 115 })
  const ghost = container.querySelector('[data-lane="two"] [data-clip-preview="a"]')
  expect(ghost).not.toBeNull()
  expect(useTimelineStore.getState().tracks[0].clips).toHaveLength(1)
  fireEvent.pointerUp(clip, { clientX: 120, clientY: 115 })
  expect(useTimelineStore.getState().tracks[0].clips).toHaveLength(0)
  expect(useTimelineStore.getState().tracks[1].clips[0]).toMatchObject({
    id: 'a',
    trackId: 'two',
    outputStart: 2,
  })
  expect(useTimelineStore.getState().undoStack).toHaveLength(1)
  void act(() => useTimelineStore.getState().undo())
  expect(useTimelineStore.getState().tracks[0].clips[0].outputStart).toBe(0)
})
it('Escape cancels an active move without creating history', () => {
  const { container, clip } = setup()
  fireEvent.pointerDown(clip, { button: 0, clientX: 40, clientY: 50 })
  fireEvent.pointerMove(clip, { clientX: 120, clientY: 115 })
  fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' })
  fireEvent.pointerUp(clip, { clientX: 120, clientY: 115 })
  expect(container.querySelector('[data-clip-preview]')).toBeNull()
  expect(useTimelineStore.getState().tracks[0].clips[0].outputStart).toBe(0)
  expect(useTimelineStore.getState().undoStack).toHaveLength(0)
})
it('trims and restores clip edges without deleting hidden redactions', () => {
  setup()
  const handle = screen.getByRole('button', { name: 'Trim clip end' })
  fireEvent.pointerDown(handle, { button: 0, clientX: 200, clientY: 50 })
  fireEvent.pointerMove(handle, { clientX: 120, clientY: 50 })
  fireEvent.pointerUp(handle, { clientX: 120, clientY: 50 })
  expect(useTimelineStore.getState().tracks[0].clips[0].sourceEnd).toBe(3)
  fireEvent.pointerDown(handle, { button: 0, clientX: 120, clientY: 50 })
  fireEvent.pointerMove(handle, { clientX: 240, clientY: 50 })
  fireEvent.pointerUp(handle, { clientX: 240, clientY: 50 })
  expect(useTimelineStore.getState().tracks[0].clips[0].sourceEnd).toBe(6)
})
it('a click without dragging does not create a move history entry', () => {
  const { clip } = setup()
  fireEvent.pointerDown(clip, { button: 0, clientX: 40, clientY: 50 })
  fireEvent.pointerUp(clip, { clientX: 40, clientY: 50 })
  fireEvent.click(clip)
  expect(useTimelineStore.getState().selectedClipId).toBe('a')
  expect(useTimelineStore.getState().undoStack).toHaveLength(0)
})
it('Shift-selects two clips and moves them together without changing their gap', () => {
  const { container } = setup()
  act(() => {
    const state = useTimelineStore.getState()
    const first = state.tracks[0].clips[0]
    state.loadFromProject(
      [source],
      [
        {
          ...state.tracks[0],
          clips: [first, { ...first, id: 'b', sourceStart: 5, sourceEnd: 7, outputStart: 7 }],
        },
        state.tracks[1],
      ],
    )
  })
  const a = container.querySelector('[data-clip-id="a"]')!
  const b = container.querySelector('[data-clip-id="b"]')!
  fireEvent.click(a)
  fireEvent.click(b, { shiftKey: true })
  expect(useTimelineStore.getState().selectedClipIds).toEqual(['a', 'b'])
  fireEvent.pointerDown(a, { button: 0, clientX: 40, clientY: 50 })
  fireEvent.pointerMove(a, { clientX: 120, clientY: 115 })
  expect(container.querySelectorAll('[data-lane="two"] [data-clip-preview]')).toHaveLength(2)
  fireEvent.pointerUp(a, { clientX: 120, clientY: 115 })
  expect(useTimelineStore.getState().tracks[1].clips.map((clip) => clip.outputStart)).toEqual([
    2, 9,
  ])
  expect(useTimelineStore.getState().undoStack).toHaveLength(1)
})

function setupGroupedClips() {
  const { container } = setup()
  const timeline = useTimelineStore.getState
  act(() => {
    const [one, two] = timeline().tracks
    const first = one.clips[0]
    timeline().loadFromProject(
      [source],
      [
        one,
        { ...two, clips: [{ ...first, id: 'b', trackId: 'two', outputStart: 6 }] },
        { ...two, id: 'three', name: 'three' },
      ],
    )
    timeline().groupClips(['a', 'b'])
  })
  const clip = (id: string) => container.querySelector(`[data-clip-id="${id}"]`)!
  const preview = (id: string) =>
    container.querySelector<HTMLElement>(`[data-clip-preview="${id}"]`)
  return { container, timeline, clip, preview }
}

it('previews and moves a group from one selected member, preserving time and lane offsets', () => {
  const { timeline, clip, preview } = setupGroupedClips()
  const anchor = clip('a')
  const original = timeline().tracks
  const group = original[0].clips[0].group
  const history = timeline().undoStack.length
  fireEvent.click(anchor)
  expect(timeline().selectedClipIds).toEqual(['a'])
  fireEvent.pointerDown(anchor, { button: 0, clientX: 40, clientY: 50 })
  fireEvent.pointerMove(anchor, { clientX: 120, clientY: 115 })
  expect(preview('a')?.closest('[data-lane]')?.getAttribute('data-lane')).toBe('two')
  expect(preview('b')?.closest('[data-lane]')?.getAttribute('data-lane')).toBe('three')
  expect(timeline().tracks).toBe(original)
  fireEvent.pointerUp(anchor, { clientX: 120, clientY: 115 })
  expect(timeline().tracks[1].clips[0]).toMatchObject({ id: 'a', outputStart: 2, group })
  expect(timeline().tracks[2].clips[0]).toMatchObject({ id: 'b', outputStart: 8, group })
  expect(timeline().selectedClipIds).toEqual(['a'])
  expect(timeline().selectedTrackId).toBe('two')
  expect(timeline().undoStack).toHaveLength(history + 1)
  void act(() => timeline().undo())
  expect(timeline().tracks).toEqual(original)
})

it('moves all selected members with the second member as the anchor and rejects an invalid lane', () => {
  const { timeline, clip, preview } = setupGroupedClips()
  fireEvent.click(clip('a'))
  const anchor = clip('b')
  fireEvent.click(anchor, { shiftKey: true })
  expect(timeline().selectedClipIds).toEqual(['a', 'b'])
  fireEvent.pointerDown(anchor, { button: 0, clientX: 280, clientY: 115 })
  fireEvent.pointerMove(anchor, { clientX: 360, clientY: 50 })
  expect(preview('a')).toBeNull()
  expect(preview('b')).toBeNull()
  const original = timeline().tracks
  const history = timeline().undoStack.length
  fireEvent.pointerUp(anchor, { clientX: 360, clientY: 50 })
  expect(timeline().tracks).toBe(original)
  expect(timeline().undoStack).toHaveLength(history)

  fireEvent.pointerDown(anchor, { button: 0, clientX: 280, clientY: 115 })
  fireEvent.pointerMove(anchor, { clientX: 360, clientY: 180 })
  expect(preview('a')?.closest('[data-lane]')?.getAttribute('data-lane')).toBe('two')
  expect(preview('b')?.closest('[data-lane]')?.getAttribute('data-lane')).toBe('three')
  fireEvent.pointerUp(anchor, { clientX: 360, clientY: 180 })
  expect(timeline().tracks[1].clips[0]).toMatchObject({ id: 'a', outputStart: 2 })
  expect(timeline().tracks[2].clips[0]).toMatchObject({ id: 'b', outputStart: 8 })
  expect(timeline().selectedClipId).toBe('b')
  expect(timeline().selectedClipIds).toEqual(['a', 'b'])
})

it('expands each touched group once when a selected ungrouped clip anchors a mixed move', () => {
  const { timeline, clip, container } = setupGroupedClips()
  act(() => {
    const [one, two, three] = timeline().tracks
    const first = { ...one.clips[0], group: undefined }
    timeline().loadFromProject(
      [source],
      [
        {
          ...one,
          clips: [
            ...one.clips,
            { ...first, id: 'c', outputStart: 12 },
            { ...first, id: 'anchor', outputStart: 28 },
          ],
        },
        {
          ...two,
          clips: [...two.clips, { ...first, id: 'd', trackId: 'two', outputStart: 18 }],
        },
        { ...three, clips: [{ ...first, id: 'unrelated', trackId: 'three', outputStart: 20 }] },
      ],
    )
    timeline().groupClips(['c', 'd'])
    timeline().setSelectedClipIds(['a', 'b', 'c', 'anchor'])
  })
  const anchor = clip('anchor')
  fireEvent.pointerDown(anchor, { button: 0, clientX: 650, clientY: 50 })
  fireEvent.pointerMove(anchor, { clientX: 730, clientY: 50 })
  expect(
    Array.from(container.querySelectorAll('[data-clip-preview]'), (element) =>
      element.getAttribute('data-clip-preview'),
    ).sort(),
  ).toEqual(['a', 'anchor', 'b', 'c', 'd'])
  const before = timeline().tracks.flatMap((track) => track.clips)
  fireEvent.pointerUp(anchor, { clientX: 730, clientY: 50 })
  const after = timeline().tracks.flatMap((track) => track.clips)
  const delta = after.find((item) => item.id === 'anchor')!.outputStart - 28
  expect(delta).toBeGreaterThan(0)
  expect(after).toHaveLength(before.length)
  for (const item of before) {
    expect(after.find((moved) => moved.id === item.id)).toMatchObject({
      outputStart: item.outputStart + (item.id === 'unrelated' ? 0 : delta),
      trackId: item.trackId,
    })
  }
  expect(timeline().selectedClipIds).toEqual(['a', 'b', 'c', 'anchor'])
})

it('blocks a group drag with a locked unselected mate but permits an individual trim', () => {
  const { timeline, clip, preview } = setupGroupedClips()
  act(() => {
    timeline().setClipsLocked(['b'], true)
  })
  const anchor = clip('a')
  const original = timeline().tracks
  const history = timeline().undoStack.length
  fireEvent.pointerDown(anchor, { button: 0, clientX: 40, clientY: 50 })
  fireEvent.pointerMove(anchor, { clientX: 120, clientY: 50 })
  expect(timeline().clipEditBlock?.reason).toBe('lockedGroup')
  expect(preview('a')).toBeNull()
  expect(preview('b')).toBeNull()
  fireEvent.pointerUp(anchor, { clientX: 120, clientY: 50 })
  expect(timeline().tracks).toBe(original)
  expect(timeline().undoStack).toHaveLength(history)

  const handle = screen.getByRole('button', { name: 'Trim clip end' })
  fireEvent.pointerDown(handle, { button: 0, clientX: 200, clientY: 50 })
  fireEvent.pointerMove(handle, { clientX: 120, clientY: 50 })
  fireEvent.pointerUp(handle, { clientX: 120, clientY: 50 })
  expect(timeline().tracks[0].clips[0].sourceEnd).toBe(3)
  expect(timeline().tracks[1].clips[0]).toBe(original[1].clips[0])
})

it('exposes passive group and lock indicators and leaves their actions in the clip menu', () => {
  const { timeline, clip } = setupGroupedClips()
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  act(() => {
    timeline().setClipsLocked(['b'], true)
  })
  const group = screen.getAllByRole('img', { name: 'Grouped clip' })[0]
  const lock = screen.getByRole('img', { name: 'Locked clip' })
  for (const badge of [group, lock]) {
    expect(badge.tabIndex).toBe(-1)
    expect(badge.closest('button')).toBeNull()
    expect(badge.hasAttribute('title')).toBe(false)
  }
  fireEvent.click(group)
  expect(timeline().selectedClipIds).toEqual(['a'])
  fireEvent.click(lock)
  expect(timeline().selectedClipIds).toEqual(['b'])
  expect(timeline().tracks[1].clips[0].locked).toBe(true)
  fireEvent.contextMenu(clip('b'))
  for (const action of screen.getAllByRole('menuitem')) {
    expect(action.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
  }
  fireEvent.click(screen.getByRole('menuitem', { name: 'Unlock clip' }))
  expect(screen.queryByRole('img', { name: 'Locked clip' })).toBeNull()
  fireEvent.contextMenu(clip('a'))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Rename group…' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Group name' }), {
    target: { value: 'Dialogue' },
  })
  fireEvent.submit(screen.getByRole('textbox', { name: 'Group name' }).closest('form')!)
  expect(screen.getAllByRole('img', { name: 'Clip group: Dialogue' })).toHaveLength(2)
  fireEvent.contextMenu(clip('a'))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Ungroup clips' }))
  expect(screen.queryByRole('img', { name: 'Clip group: Dialogue' })).toBeNull()
})

it('locks and unlocks only explicitly selected clips from the button after FX', () => {
  const { timeline, clip } = setupGroupedClips()
  act(() => {
    const [one, two, three] = timeline().tracks
    timeline().loadFromProject(
      [source],
      [
        one,
        two,
        { ...three, clips: [{ ...one.clips[0], id: 'c', trackId: 'three', group: undefined }] },
      ],
    )
  })
  const lockButton = screen.getByRole('button', { name: 'Lock clip' }) as HTMLButtonElement
  expect(screen.getByRole('button', { name: 'Clip effects' }).nextElementSibling).toBe(lockButton)
  expect(lockButton.disabled).toBe(true)
  const lockedIds = () =>
    timeline()
      .tracks.flatMap((track) => track.clips)
      .filter((item) => item.locked)
      .map((item) => item.id)
  const history = timeline().undoStack.length

  fireEvent.click(clip('a'))
  expect(lockButton.disabled).toBe(false)
  lockButton.focus()
  fireEvent.click(lockButton)
  expect(screen.getByRole('button', { name: 'Unlock clip' })).toBe(lockButton)
  expect(document.activeElement).toBe(lockButton)
  expect(lockedIds()).toEqual(['a'])
  expect(timeline().selectedClipIds).toEqual(['a'])
  expect(timeline().undoStack).toHaveLength(history + 1)

  fireEvent.click(clip('c'), { shiftKey: true })
  fireEvent.click(screen.getByRole('button', { name: 'Lock clips' }))
  expect(lockedIds()).toEqual(['a', 'c'])
  expect(timeline().undoStack).toHaveLength(history + 2)
  fireEvent.click(screen.getByRole('button', { name: 'Unlock clips' }))
  expect(lockedIds()).toEqual([])
  expect(timeline().undoStack).toHaveLength(history + 3)
  expect(timeline().selectedClipIds).toEqual(['a', 'c'])
  fireEvent.click(screen.getByRole('button', { name: 'Lock clips' }))
  expect(lockedIds()).toEqual(['a', 'c'])
  expect(timeline().undoStack).toHaveLength(history + 4)
  void act(() => timeline().undo())
  expect(lockedIds()).toEqual([])
})

it('disables toolbar locking for a range, redaction, or transcript selection', () => {
  setup()
  const timeline = useTimelineStore.getState()
  const editor = useEditorStore.getState()
  const button = screen.getByRole('button', { name: 'Lock clip' }) as HTMLButtonElement
  act(() => timeline.setSelectedClipIds(['a']))
  expect(button.disabled).toBe(false)

  act(() => editor.setSelection({ origin: 'timeline', trackId: 'one', start: 1, end: 2 }))
  expect(button.disabled).toBe(true)
  act(() => {
    editor.setSelection(null)
    timeline.redactRange('one', 1, 2)
    timeline.selectRedaction('a', useTimelineStore.getState().tracks[0].clips[0].redactions![0].id)
  })
  expect(button.disabled).toBe(true)

  act(() => {
    timeline.setSelectedClipIds(['a'])
    useTranscriptStore.getState().setSelectedTranscriptUnitIds(new Set(['unit']))
  })
  expect(button.disabled).toBe(true)
  expect(useTimelineStore.getState().tracks[0].clips[0].locked).toBeUndefined()
})

it('an outside drop cancels instead of committing the last valid preview', () => {
  const { clip } = setup()
  fireEvent.pointerDown(clip, { button: 0, clientX: 40, clientY: 50 })
  fireEvent.pointerMove(clip, { clientX: 120, clientY: 115 })
  fireEvent.pointerMove(clip, { clientX: 120, clientY: 400 })
  fireEvent.pointerUp(clip, { clientX: 120, clientY: 400 })
  expect(useTimelineStore.getState().tracks[0].clips[0].outputStart).toBe(0)
  expect(useTimelineStore.getState().undoStack).toHaveLength(0)
})
it('marquee-selects clips from blank lane space without moving them', () => {
  const { container } = setup()
  const lane = container.querySelector('[data-lane="one"]')!
  fireEvent.pointerDown(lane, { button: 0, clientX: 250, clientY: 80 })
  fireEvent.pointerMove(lane, { clientX: 10, clientY: 32 })
  fireEvent.pointerUp(lane, { clientX: 10, clientY: 32 })
  expect(useTimelineStore.getState().selectedClipIds).toEqual(['a'])
  expect(useTimelineStore.getState().undoStack).toHaveLength(0)
})
it('keyboard users can adjust a focused trim handle', () => {
  setup()
  fireEvent.keyDown(screen.getByRole('button', { name: 'Trim clip end' }), {
    key: 'ArrowLeft',
    code: 'ArrowLeft',
    shiftKey: true,
  })
  expect(useTimelineStore.getState().tracks[0].clips[0].sourceEnd).toBeCloseTo(4.9)
  expect(useTimelineStore.getState().undoStack).toHaveLength(1)
})
it('keeps the preview pixel position when a move extends the timeline', () => {
  const { container, clip } = setup()
  fireEvent.pointerDown(clip, { button: 0, clientX: 40, clientY: 50 })
  fireEvent.pointerMove(clip, { clientX: 780, clientY: 115 })
  const previewLeft = (container.querySelector('[data-clip-preview="a"]') as HTMLElement).style.left
  fireEvent.pointerUp(clip, { clientX: 780, clientY: 115 })
  expect((container.querySelector('[data-clip-id="a"]') as HTMLElement).style.left).toBe(
    previewLeft,
  )
})
it('ignores wheel zoom until the active pointer gesture ends', () => {
  const { container, clip } = setup()
  fireEvent.pointerDown(clip, { button: 0, clientX: 40, clientY: 50 })
  fireEvent.pointerMove(clip, { clientX: 120, clientY: 115 })
  const before = (container.querySelector('[data-clip-preview="a"]') as HTMLElement).style.left
  fireEvent.wheel(clip, { deltaY: -100 })
  expect((container.querySelector('[data-clip-preview="a"]') as HTMLElement).style.left).toBe(
    before,
  )
})
it('fits a reopened short edit rather than the hidden full source recording', () => {
  const longSource = { ...source, metadata: { ...source.metadata, durationSeconds: 3600 } }
  useTimelineStore.getState().initFromAudioSource(longSource)
  const state = useTimelineStore.getState()
  state.loadFromProject(
    [longSource],
    [{ ...state.tracks[0], clips: [{ ...state.tracks[0].clips[0], sourceEnd: 10 }] }],
  )
  const { container } = render(
    <WaveformView duration={10} providersBySource={new Map()} onAddTrack={() => {}} />,
  )
  expect((container.querySelector('[data-clip-id]') as HTMLElement).style.width).toBe('800px')
})
it('a second ordinary click deselects a clip but retains its range for redaction', () => {
  const { clip } = setup()
  for (let i = 0; i < 2; i++) {
    fireEvent.pointerDown(clip, { button: 0, clientX: 40, clientY: 50 })
    fireEvent.pointerUp(clip, { clientX: 40, clientY: 50 })
    fireEvent.click(clip)
  }
  expect(useTimelineStore.getState().selectedClipId).toBeNull()
  expect(useEditorStore.getState().selection).toEqual({
    origin: 'clip',
    trackId: 'one',
    start: 0,
    end: 5,
  })
  expect(useTimelineStore.getState().undoStack).toHaveLength(0)
})

it('right-click preserves a range and redacts it without muting or moving the clip', () => {
  const { clip } = setup()
  act(() =>
    useEditorStore
      .getState()
      .setSelection({ origin: 'timeline', start: 1, end: 2, trackId: 'one' }),
  )
  fireEvent.pointerDown(clip, { button: 2 })
  fireEvent.contextMenu(clip, { clientX: 60, clientY: 50 })
  expect(useEditorStore.getState().selection).toMatchObject({ start: 1, end: 2 })
  fireEvent.click(screen.getByRole('menuitem', { name: 'Redact selected range' }))
  expect(useTimelineStore.getState().tracks[0].clips[0]).toMatchObject({
    muted: false,
    outputStart: 0,
    redactions: [{ sourceStart: 1, sourceEnd: 2 }],
  })
  expect(useTimelineStore.getState().undoStack).toHaveLength(1)
})
it('mutes and unmutes a clip through the context menu with the assigned shortcut', () => {
  const { clip } = setup()
  fireEvent.contextMenu(clip)
  expect(
    screen.getByRole('menuitem', { name: 'Mute clip' }).querySelector('kbd')?.textContent,
  ).toBe('M')
  fireEvent.click(screen.getByRole('menuitem', { name: 'Mute clip' }))
  expect(useTimelineStore.getState().tracks[0].clips[0].muted).toBe(true)
  fireEvent.contextMenu(clip)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Unmute clip' }))
  expect(useTimelineStore.getState().tracks[0].clips[0].muted).toBe(false)
})
it('preserves a timeline range when dismissing the disabled blank-lane menu', () => {
  const { container } = setup()
  const range = { origin: 'timeline' as const, trackId: 'one', start: 1, end: 2 }
  act(() => useEditorStore.getState().setSelection(range))
  fireEvent.contextMenu(container.querySelector('[data-lane="one"]')!)
  const menu = screen.getByRole('menu')
  expect(menu.contains(document.activeElement)).toBe(true)
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(useEditorStore.getState().selection).toEqual(range)
})
it('keeps a multi-clip selection for mute and removes only the clicked redaction', () => {
  const { container, clip } = setup()
  act(() => {
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [
        {
          ...track,
          clips: [
            { ...track.clips[0], redactions: [{ id: 'r', sourceStart: 1, sourceEnd: 2 }] },
            { ...track.clips[0], id: 'b', outputStart: 6 },
          ],
        },
      ],
    })
    useTimelineStore.getState().setSelectedClipIds(['a', 'b'])
  })
  fireEvent.contextMenu(clip)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Mute clips' }))
  expect(useTimelineStore.getState().tracks[0].clips.map((c) => c.muted)).toEqual([true, true])
  fireEvent.contextMenu(container.querySelector('[data-redaction-id="r"]')!)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Remove redact' }))
  expect(useTimelineStore.getState().tracks[0].clips[0].redactions ?? []).toHaveLength(0)
  expect(useTimelineStore.getState().tracks[0].clips).toHaveLength(2)
  void act(() => useTimelineStore.getState().undo())
  expect(useTimelineStore.getState().tracks[0].clips[0].redactions).toMatchObject([{ id: 'r' }])
})

it('splits at the current playhead and keeps copy/paste scoped to the chosen lane', () => {
  const { clip, container } = setup()
  vi.spyOn(playerRegistry, 'getAudioPlayerInstance').mockReturnValue({
    getCurrentTime: () => 2,
  } as playerRegistry.IAudioPlayer)
  fireEvent.contextMenu(clip, { clientX: 160 })
  fireEvent.click(screen.getByRole('menuitem', { name: 'Split at playhead' }))
  expect(
    useTimelineStore.getState().tracks[0].clips.map((c) => [c.sourceStart, c.sourceEnd]),
  ).toEqual([
    [0, 2],
    [2, 5],
  ])
  fireEvent.contextMenu(container.querySelector('[data-clip-id]')!)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Copy clips' }))
  fireEvent.contextMenu(container.querySelector('[data-lane="two"]')!)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Paste at playhead' }))
  expect(useTimelineStore.getState().tracks[1].clips).toMatchObject([
    { outputStart: 2, sourceStart: 0, sourceEnd: 2 },
  ])
})
it('menu arrows skip disabled commands and Escape restores focus without editing', () => {
  const { clip, container } = setup()
  fireEvent.contextMenu(clip)
  const clipEffects = screen.getByRole('menuitem', { name: 'Clip effects' })
  expect(document.activeElement).toBe(clipEffects)
  fireEvent.keyDown(document.activeElement!, { key: 'End' })
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Delete clips' }))
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(clipEffects)
  fireEvent.keyDown(clipEffects, { key: 'ArrowRight' })
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Fade in' }))
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Fade out' }))
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(document.activeElement).toBe(clipEffects)
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(document.activeElement).toBe(container.querySelector('.audio-panel-view'))
  expect(useTimelineStore.getState().undoStack).toHaveLength(0)
})

it.each(['Escape', 'outside'])(
  'keeps range editing after context-menu dismissal via %s',
  async (dismiss) => {
    const { deleteSelection } = await import('../../actions/timelineActions')
    const { clip } = setup()
    act(() =>
      useEditorStore
        .getState()
        .setSelection({ origin: 'timeline', start: 1, end: 2, trackId: 'one' }),
    )
    fireEvent.contextMenu(clip, { clientX: 60, clientY: 50 })
    if (dismiss === 'Escape') fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    else fireEvent.pointerDown(document.body)
    expect(useTimelineStore.getState().selectedClipIds).toEqual([])
    act(() => deleteSelection())
    expect(useTimelineStore.getState().tracks[0].clips).toHaveLength(1)
    expect(useTimelineStore.getState().tracks[0].clips[0].redactions).toMatchObject([
      { sourceStart: 1, sourceEnd: 2 },
    ])
  },
)

it('marquee excludes linked children and moves the Mix with its synchronized source', () => {
  const { container } = setup()
  act(() => {
    const tracks = useTimelineStore.getState().tracks
    useTimelineStore.setState({
      tracks: [
        tracks[0],
        { ...tracks[1], clips: [{ ...tracks[0].clips[0], id: 'child', trackId: 'two' }] },
      ],
    })
    useTimelineStore.getState().setMixLink('one', ['two'])
  })
  const lane = container.querySelector('[data-lane="one"]')!
  fireEvent.pointerDown(lane, { button: 0, clientX: 250, clientY: 80 })
  fireEvent.pointerMove(lane, { clientX: 10, clientY: 150 })
  fireEvent.pointerUp(lane, { clientX: 10, clientY: 150 })
  expect(useTimelineStore.getState().selectedClipIds).toEqual(['a'])
  const clip = container.querySelector('[data-clip-id="a"]')!
  fireEvent.pointerDown(clip, { button: 0, clientX: 40, clientY: 50 })
  fireEvent.pointerMove(clip, { clientX: 120, clientY: 50 })
  fireEvent.pointerUp(clip, { clientX: 120, clientY: 50 })
  expect(useTimelineStore.getState().tracks[0].clips[0].outputStart).toBeGreaterThan(0)
  expect(useTimelineStore.getState().tracks[1].clips[0].outputStart).toBe(
    useTimelineStore.getState().tracks[0].clips[0].outputStart,
  )
})
