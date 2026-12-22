// @vitest-environment jsdom

import React from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RendererAudioSource } from '@shared/session.types'
import * as playerRegistry from '@shared/PlayerTypes'
import { useEditorStore } from '../../stores/editor.store'
import { useTranscriptStore } from '../../stores/transcript.store'
import { useTimelineStore } from '../../stores/TimelineStore'
import { usePlaybackStore } from '../../stores/PlaybackStore'
import type { WaveformDataProvider } from './WaveformDataProvider'
import { WaveformPreparationStatus } from './WaveformPreparationStatus'
import { WaveformView } from './WaveformView'
import { DelayLayer } from './DelayLayer'
import type { DelayEditor } from './UseDelayEditor'
import { useKeyboardShortcuts } from '../../hooks/useKeyboardShortcuts'
import { TranscriptPanel } from '../Transcript/TranscriptPanel'

const canvasSpy = vi.fn()
vi.mock('./CanvasWaveform', () => ({
  CanvasWaveform: (props: { provider: WaveformDataProvider }) => {
    canvasSpy(props.provider)
    return <div data-testid="waveform" />
  },
}))

const source: RendererAudioSource = {
  id: '00000000-0000-4000-8000-000000000001' as RendererAudioSource['id'],
  displayName: 'shared.mp3',
  metadata: {
    durationSeconds: 10,
    sampleRate: 48_000,
    channels: 2,
    codec: 'mp3',
    bitrateKbps: 192,
  },
  cache: {
    audioSourceId: '00000000-0000-4000-8000-000000000001' as RendererAudioSource['id'],
    sampleRate: 48_000,
    channels: 2,
    frameCount: 480_000,
    waveformLevels: [],
  },
}

const primaryMouse = { button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }

function dispatchPointerClick(target: Element) {
  return fireEvent(
    target,
    new PointerEvent('click', { ...primaryMouse, detail: 1, bubbles: true, cancelable: true }),
  )
}

function setupMixTracks() {
  const timeline = useTimelineStore.getState
  timeline().initFromAudioSource(source)
  const mix = timeline().tracks[0]
  const child = {
    ...mix,
    id: 'child',
    name: 'Microphone',
    clips: mix.clips.map((clip) => ({ ...clip, id: 'child-clip', trackId: 'child' })),
  }
  timeline().loadFromProject([source], [mix, child])
  return { timeline, mix, child }
}

describe('WaveformView managed providers', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  beforeEach(() => {
    vi.stubGlobal('PointerEvent', MouseEvent)
    useEditorStore.getState().reset()
    useTranscriptStore.getState().reset()
    canvasSpy.mockClear()
    useTimelineStore.getState().reset()
    usePlaybackStore.getState().reset()
    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: class {
        observe() {}
        disconnect() {}
      },
    })
  })

  it('aligns the overview bitmap and hover with the scrolled lane, then switches to detail', () => {
    useTimelineStore.getState().initFromAudioSource(source)
    const track = useTimelineStore.getState().tracks[0]
    const delayed = {
      ...track,
      clips: [{ ...track.clips[0], delays: [{ id: 'd', sourceFrame: 24000, frames: 24000 }] }],
    }
    const fillRect = vi.fn()
    const context = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ fillRect } as unknown as CanvasRenderingContext2D)
    try {
      const layer = (scale: number, scrollLeft: number) => (
        <DelayLayer
          track={delayed}
          editor={{} as DelayEditor}
          scale={scale}
          viewport={{ width: 600, scrollLeft }}
          onDrag={vi.fn()}
        />
      )
      const { container, rerender } = render(layer(20, 0))
      const node = container.querySelector('canvas')!
      expect(node.style.width).toBe('600px')
      expect(node.width).toBe(600)
      expect(fillRect).toHaveBeenLastCalledWith(10, 0, 10, 1)
      rerender(layer(20, 8))
      expect(node.style.left).toBe('8px')
      expect(fillRect).toHaveBeenLastCalledWith(2, 0, 10, 1)
      fireEvent.pointerMove(container, { clientX: 12 })
      expect(container.title).toBe('+0.50 s')
      fireEvent.pointerMove(container, { clientX: 110 })
      expect(container.title).toBe('')
      rerender(layer(100, 30))
      expect(container.querySelector<HTMLElement>('.delay-region')?.style.left).toBe('50px')
      rerender(layer(100, 130))
      expect(container.querySelector('.delay-region')).toBeNull()
    } finally {
      context.mockRestore()
    }
  })

  it('keeps Enter and destructive keys local when focus leaves a delay', () => {
    function Shortcuts() {
      useKeyboardShortcuts()
      return <button>Settings</button>
    }
    const state = useTimelineStore.getState
    state().initFromAudioSource(source)
    state().setSelectedClipId(state().tracks[0].clips[0].id)
    const before = state().tracks
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    try {
      const { container } = render(
        <>
          <Shortcuts />
          <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />
        </>,
      )
      fireEvent.click(container.querySelector('[data-insert-delay]')!)
      const field = document.querySelector('.delay-field input')!
      const outside = screen.getByText('Settings')
      outside.focus()
      for (const key of ['Enter', 'Delete', 'Backspace']) {
        expect(fireEvent.keyDown(outside, { key, code: key })).toBe(true)
        expect(state().tracks).toBe(before)
      }
      fireEvent.keyDown(field, { key: 'Enter', code: 'Enter' })
      expect(state().tracks[0].clips[0].delays).toHaveLength(1)
    } finally {
      context.mockRestore()
    }
  })

  it('keeps an unselected focused edit mounted below the detail cutoff until focus leaves', () => {
    const store = useTimelineStore.getState()
    store.initFromAudioSource(source)
    const track = useTimelineStore.getState().tracks[0]
    store.loadFromProject(
      [source],
      [
        {
          ...track,
          clips: [
            {
              ...track.clips[0],
              redactions: [{ id: 'focused', sourceStart: 1, sourceEnd: 1.24 }],
            },
          ],
        },
      ],
    )
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    try {
      const { container } = render(
        <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />,
      )
      const viewport = container.querySelector<HTMLElement>('.audio-timeline-viewport')!
      Object.defineProperties(viewport, {
        clientWidth: { value: 800 },
        scrollWidth: { value: 2400 },
      })
      const focused = screen.getByRole('button', { name: 'Redaction 1.00–1.24 s' })
      act(() => focused.focus())
      expect(focused.getAttribute('aria-pressed')).toBe('false')
      fireEvent.click(screen.getByTitle('Zoom out'))
      expect(document.activeElement).toBe(focused)
      expect(container.querySelector('[data-redaction-id="focused"] button')).toBe(focused)
      act(() => focused.blur())
      expect(container.querySelector('[data-redaction-id="focused"]')).toBeNull()
      expect(container.querySelectorAll('.redaction-overview-canvas')).toHaveLength(1)
    } finally {
      canvas.mockRestore()
    }
  })

  it('jumps and follows the editing-time playhead without treating its scroll as manual pan', () => {
    useTimelineStore.getState().initFromAudioSource(source)
    const playback = usePlaybackStore.getState()
    playback.setDuration(10, 8)
    playback.setCurrentTime(4, 2)
    const { container } = render(
      <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />,
    )
    const controls = within(screen.getByRole('group', { name: 'Timeline playback navigation' }))
    const follow = controls.getByRole('button', { name: 'Follow playback' })
    const jump = controls.getByRole('button', { name: 'Jump to playhead' })
    const viewport = container.querySelector<HTMLElement>('.audio-timeline-viewport')!
    const scrollbar = screen.getByRole('region', { name: 'Pan timeline' })
    Object.defineProperties(viewport, { clientWidth: { value: 200 }, scrollWidth: { value: 800 } })

    fireEvent.click(jump)
    expect(viewport.scrollLeft).toBe(220)
    expect(usePlaybackStore.getState().outputCurrentTime).toBe(2)
    expect(follow.getAttribute('aria-pressed')).toBe('false')
    act(() => playback.setCurrentTime(0.5))
    fireEvent.click(jump)
    expect(viewport.scrollLeft).toBe(0)
    act(() => playback.setCurrentTime(10))
    fireEvent.click(jump)
    expect(viewport.scrollLeft).toBe(600)

    act(() => playback.setCurrentTime(4))
    fireEvent.click(follow)
    expect(viewport.scrollLeft).toBe(284)
    act(() => {
      playback.setPlaying(true)
      playback.setCurrentTime(5.5)
    })
    expect(viewport.scrollLeft).toBe(284)
    act(() => playback.setCurrentTime(6))
    expect(viewport.scrollLeft).toBe(444)
    fireEvent.scroll(viewport)
    fireEvent.scroll(scrollbar)
    expect(follow.getAttribute('aria-pressed')).toBe('true')

    act(() => playback.setPlaying(false))
    act(() => playback.setCurrentTime(1))
    expect(viewport.scrollLeft).toBe(444)
    act(() => playback.setPlaying(true))
    expect(viewport.scrollLeft).toBe(44)
    act(() => playback.setCurrentTime(0.1))
    expect(viewport.scrollLeft).toBe(0)
    fireEvent.wheel(viewport, { deltaX: 20, deltaY: 1 })
    expect(follow.getAttribute('aria-pressed')).toBe('false')
    expect(controls.getByRole('status').textContent).toBe('Follow playback off')
    Object.defineProperties(scrollbar, { clientWidth: { value: 200 }, scrollWidth: { value: 800 } })
    fireEvent.keyDown(scrollbar, { key: 'End' })
    expect([scrollbar.scrollLeft, viewport.scrollLeft]).toEqual([600, 600])
    fireEvent.keyDown(scrollbar, { key: 'Home' })
    expect([scrollbar.scrollLeft, viewport.scrollLeft]).toEqual([0, 0])
  })

  it('consumes the outside press, release, and click while leaving the following click usable', () => {
    vi.unstubAllGlobals()
    useTimelineStore.getState().initFromAudioSource(source)
    const onAddTrack = vi.fn()
    const { container } = render(
      <WaveformView duration={10} providersBySource={new Map()} onAddTrack={onAddTrack} />,
    )
    const clip = container.querySelector('[data-clip-id]')!
    const audioPanel = container.querySelector('.audio-panel-view')
    const addTrack = screen.getByRole('button', { name: '+ Add Track' })
    const editorPointerHandler = vi.fn()
    addTrack.addEventListener('pointerdown', editorPointerHandler)
    addTrack.addEventListener('pointerup', editorPointerHandler)

    fireEvent.contextMenu(clip)
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Clip effects' }), { key: 'ArrowRight' })
    expect(screen.getAllByRole('menu')).toHaveLength(2)

    expect(fireEvent.pointerDown(addTrack, primaryMouse)).toBe(false)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(audioPanel)
    fireEvent.pointerUp(addTrack, primaryMouse)
    expect(dispatchPointerClick(addTrack)).toBe(false)
    expect(editorPointerHandler).not.toHaveBeenCalled()
    expect(onAddTrack).not.toHaveBeenCalled()

    fireEvent.pointerDown(addTrack, primaryMouse)
    fireEvent.pointerUp(addTrack, primaryMouse)
    dispatchPointerClick(addTrack)
    expect(editorPointerHandler).toHaveBeenCalledTimes(2)
    expect(onAddTrack).toHaveBeenCalledOnce()
  })

  it('leaves later secondary and primary gestures usable when dismissal emits no click', () => {
    vi.unstubAllGlobals()
    useTimelineStore.getState().initFromAudioSource(source)
    const onAddTrack = vi.fn()
    const { container } = render(
      <WaveformView duration={10} providersBySource={new Map()} onAddTrack={onAddTrack} />,
    )
    const clip = container.querySelector('[data-clip-id]')!
    const split = screen.getByRole<HTMLButtonElement>('button', { name: 'Split at playhead' })
    expect(split.disabled).toBe(true)

    fireEvent.contextMenu(clip)
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.pointerDown(split, primaryMouse)
    fireEvent.pointerUp(split, primaryMouse)
    expect(screen.queryByRole('menu')).toBeNull()

    const addTrack = screen.getByRole('button', { name: '+ Add Track' })
    const secondaryMouse = { ...primaryMouse, button: 2 }
    const release = vi.fn()
    addTrack.addEventListener('pointerup', release, { once: true })
    fireEvent.pointerDown(addTrack, secondaryMouse)
    expect(fireEvent.pointerUp(addTrack, secondaryMouse)).toBe(true)
    expect(release).toHaveBeenCalledOnce()
    expect(onAddTrack).not.toHaveBeenCalled()

    fireEvent.pointerDown(addTrack, primaryMouse)
    fireEvent.pointerUp(addTrack, primaryMouse)
    dispatchPointerClick(addTrack)
    expect(onAddTrack).toHaveBeenCalledOnce()
  })

  it('lets a primary click activate a command within the timeline submenu', () => {
    vi.unstubAllGlobals()
    vi.stubGlobal('CSS', { escape: (id: string) => id })
    useTimelineStore.getState().initFromAudioSource(source)
    const { container } = render(
      <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />,
    )
    const bounds = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(200, 200, 200, 100))
    try {
      fireEvent.contextMenu(container.querySelector('[data-clip-id]')!)
      fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Clip effects' }), {
        key: 'ArrowRight',
      })
      const submenu = screen.getByRole('menu', { name: 'Clip effects' })
      const fadeIn = within(submenu).getByRole('menuitem', { name: 'Fade in' })

      expect(fireEvent.pointerDown(fadeIn, primaryMouse)).toBe(true)
      fireEvent.pointerUp(fadeIn, primaryMouse)
      dispatchPointerClick(fadeIn)
      expect(screen.queryByRole('menu')).toBeNull()
      expect(screen.getByRole('dialog', { name: 'Fade in' })).toBeTruthy()
    } finally {
      bounds.mockRestore()
    }
  })

  it('shows linked recordings read-only and collapses their lanes', () => {
    useTimelineStore.getState().initFromAudioSource(source)
    const mix = useTimelineStore.getState().tracks[0]
    const child = {
      ...mix,
      id: 'child',
      name: 'Linked microphone',
      clips: mix.clips.map((clip) => ({
        ...clip,
        id: 'child-clip',
        trackId: 'child',
        redactions: [{ id: 'child-redaction', sourceStart: 1, sourceEnd: 2 }],
      })),
    }
    useTimelineStore.setState({
      tracks: [{ ...mix, mixLink: { stemTrackIds: [child.id] } }, child],
    })
    const { container } = render(
      <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />,
    )
    const childLane = container.querySelector('[data-lane="child"]')!
    expect(childLane.querySelector('.clip-trim-handle')).toBeNull()
    expect(childLane.querySelector('[data-redaction-id]')).toBeNull()
    expect(screen.queryByLabelText('Mute Linked microphone')).toBeNull()
    const before = useTimelineStore.getState().selectedTrackId
    fireEvent.click(childLane)
    fireEvent.contextMenu(childLane)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(useTimelineStore.getState().selectedTrackId).toBe(before)
    const linkButton = screen.getByLabelText('Linked recordings')
    expect(linkButton.getAttribute('aria-pressed')).toBe('true')
    expect(linkButton.querySelector('svg')?.getAttribute('stroke-width')).toBe('1.7')
    expect(linkButton.querySelector('svg')?.getAttribute('stroke-linecap')).toBe('round')
    fireEvent.contextMenu(screen.getByLabelText(`${mix.name} track actions`))
    for (const item of screen.getAllByRole('menuitem')) {
      expect(item.querySelector('svg')).toBeTruthy()
      expect(item.querySelector('kbd')).toBeNull()
    }
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide linked recordings' }))
    expect(container.querySelector('[data-lane="child"]')).toBeNull()
    fireEvent.contextMenu(screen.getByLabelText(`${mix.name} track actions`))
    for (const item of screen.getAllByRole('menuitem')) {
      expect(item.querySelector('svg')).toBeTruthy()
      expect(item.querySelector('kbd')).toBeNull()
    }
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show linked recordings' }))
    expect(container.querySelector('[data-lane="child"]')).not.toBeNull()
    fireEvent.click(linkButton)
    fireEvent.click(screen.getByRole('button', { name: 'Save links' }))
    act(() =>
      useEditorStore
        .getState()
        .setSelection({ origin: 'timeline', trackId: mix.id, start: 1, end: 2 }),
    )
    expect(container.querySelector('.audio-footer')?.textContent).toContain('1.00–2.00 s')
    act(() => {
      useEditorStore.getState().setSelection(null)
      useTimelineStore.getState().setSelectedClipIds(['child-clip'])
    })
    const lockButton = screen.getByRole('button', { name: 'Lock clip' }) as HTMLButtonElement
    expect(lockButton.disabled).toBe(true)
    act(() => useTimelineStore.getState().setSelectedClipIds(['child-clip', mix.clips[0].id]))
    expect(lockButton.disabled).toBe(false)
    fireEvent.click(lockButton)
    expect(useTimelineStore.getState().tracks[0].clips[0].locked).toBe(true)
    expect(useTimelineStore.getState().tracks[1].clips[0].locked).toBeUndefined()
  })

  it('offers replacement for the existing ruler range and draws selected child sources', () => {
    useTimelineStore.getState().initFromAudioSource(source)
    const mix = useTimelineStore.getState().tracks[0]
    const child = {
      ...mix,
      id: 'child',
      name: 'Independent source',
      clips: mix.clips.map((clip) => ({ ...clip, id: 'child-clip', trackId: 'child' })),
    }
    const master = {
      ...mix,
      mixLink: { stemTrackIds: [child.id] },
      clips: mix.clips.map((clip) => ({
        ...clip,
        sourceOverrides: [
          { id: 'override', sourceStart: 2, sourceEnd: 4, stemTrackIds: [child.id] },
        ],
      })),
    }
    useTimelineStore.setState({ tracks: [master, child] })
    useEditorStore
      .getState()
      .setSelection({ origin: 'timeline', trackId: mix.id, start: 2, end: 4 })
    const provider = {} as WaveformDataProvider
    const { container } = render(
      <WaveformView
        duration={10}
        providersBySource={new Map([[source.id, provider]])}
        onAddTrack={vi.fn()}
      />,
    )
    expect(screen.getAllByText('Replace audio…')).toHaveLength(2)
    fireEvent.contextMenu(container.querySelector(`[data-lane="${mix.id}"] .waveform-clip`)!)
    expect(screen.getByRole('menuitem', { name: 'Replace audio…' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Redact selected range' })).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(container.querySelector('[data-range-handle]')).toBeNull()
    const reveal = vi.fn()
    container.querySelector('.mix-replace-trigger')!.scrollIntoView = reveal
    fireEvent.click(container.querySelector('.mix-range-toolbar button')!)
    expect(reveal).toHaveBeenCalledOnce()
    const sourceWaveform = container.querySelector(
      `[data-lane="${mix.id}"] [data-source-override="override"]`,
    )
    expect(sourceWaveform?.getAttribute('data-waveform-track')).toBe('child')
    expect(sourceWaveform?.querySelector('[data-testid="waveform"]')).not.toBeNull()
    act(() => useEditorStore.getState().setSelection(null))
    expect(screen.getByTitle('Sources: Independent source')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Sources: Independent source' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(container.querySelectorAll('[data-range-handle]')).toHaveLength(2)
    expect(screen.getAllByText('Edit replacement…')).toHaveLength(2)
    const boundsSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      right: 600,
      top: 300,
      bottom: 600,
      width: 500,
      height: 300,
    } as DOMRect)
    fireEvent.click(container.querySelector('.mix-range-toolbar button')!)
    fireEvent.change(screen.getByLabelText('End (seconds)'), { target: { value: '5' } })
    fireEvent.blur(screen.getByLabelText('End (seconds)'))
    fireEvent.click(screen.getByText('Cancel'))
    expect(useEditorStore.getState().selection?.end).toBe(4)
    boundsSpy.mockRestore()

    expect(useEditorStore.getState().selection).toEqual({
      origin: 'timeline',
      trackId: mix.id,
      start: 2,
      end: 4,
    })
  })

  function applyLink() {
    fireEvent.click(screen.getAllByLabelText('Linked recordings')[0])
    fireEvent.click(screen.getByLabelText('Microphone'))
    fireEvent.click(
      screen.getByLabelText('These recordings are already aligned. Preserve their current timing.'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Link to Mix' }))
  }

  it('keeps a repeated Mix hint for two seconds after the latest successful link', async () => {
    const { timeline } = setupMixTracks()
    render(<WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />)
    vi.useFakeTimers()
    try {
      const hint = 'Links updated · Undo available'
      applyLink()
      expect(screen.getByText(hint)).toBeTruthy()
      await act(async () => {
        vi.advanceTimersByTime(1500)
        await timeline().undo()
      })
      expect(timeline().tracks[0].mixLink).toBeUndefined()
      applyLink()
      expect(timeline().tracks[0].mixLink?.stemTrackIds).toEqual(['child'])
      await act(async () => {
        vi.advanceTimersByTime(1999)
      })
      expect(screen.getByText(hint)).toBeTruthy()
      await act(async () => {
        vi.advanceTimersByTime(1)
      })
      expect(screen.queryByText(hint)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('explains why enrolling a protected recording fails and allows the same link after unlock', () => {
    const { timeline } = setupMixTracks()
    timeline().setClipsLocked(['child-clip'], true)
    render(<WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />)
    applyLink()
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
      'Ungroup and unlock the clips on this track before linking it to a Mix.',
    ])
    expect(timeline().clipEditBlock).toBeNull()
    expect(timeline().tracks[0].mixLink).toBeUndefined()
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Cancel'))
    act(() => {
      timeline().setClipsLocked(['child-clip'], false)
    })
    applyLink()
    expect(timeline().tracks[0].mixLink?.stemTrackIds).toEqual(['child'])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('reports only the lock for Restore Mix and unlink of a used recording', () => {
    const { timeline, mix } = setupMixTracks()
    timeline().setMixLink(mix.id, ['child'])
    timeline().replaceMixSources(mix.id, 2, 4, ['child'])
    timeline().setClipsLocked([mix.clips[0].id], true)
    const before = timeline().tracks
    const { container } = render(
      <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />,
    )
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      right: 600,
      top: 300,
      bottom: 600,
      width: 500,
      height: 300,
    } as DOMRect)
    const edit = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sources: Microphone' }))
      container.querySelector('.mix-replace-trigger')!.scrollIntoView = vi.fn()
      fireEvent.click(container.querySelector('.mix-range-toolbar button')!)
    }
    edit()
    fireEvent.click(screen.getByRole('button', { name: 'Restore Mix' }))
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
      'Can’t edit: unlock the protected clip first.',
    ])
    expect(timeline().clipEditBlock).toBeNull()
    expect(timeline().tracks).toBe(before)
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Cancel'))
    fireEvent.click(screen.getByLabelText('Linked recordings'))
    fireEvent.click(screen.getByText('Unlink all'))
    fireEvent.click(
      screen.getByLabelText(
        'Removing a recording restores the entire affected replacement interval to Mix, including other selected recordings in that interval.',
      ),
    )
    fireEvent.click(screen.getByText('Save links'))
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
      'Can’t edit: unlock the protected clip first.',
    ])
    expect(timeline().clipEditBlock).toBeNull()
    expect(timeline().tracks).toBe(before)
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Cancel'))
    act(() => {
      timeline().setClipsLocked([mix.clips[0].id], false)
    })
    edit()
    fireEvent.click(screen.getByRole('button', { name: 'Restore Mix' }))
    expect(timeline().tracks[0].clips[0].sourceOverrides).toEqual([])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each(['on the replacement', 'on the adjacent clip'])(
    'preserves the range and playhead through the release click with a lock %s',
    (lockLocation) => {
      const { timeline, mix } = setupMixTracks()
      timeline().setMixLink(mix.id, ['child'])
      const seam = 5.08
      timeline().setSelectedClipId(mix.clips[0].id)
      timeline().splitAt(seam)
      const [left, right] = timeline().tracks[0].clips
      const lockOnReplacement = lockLocation === 'on the replacement'
      const lockedId = lockOnReplacement ? left.id : right.id
      timeline().replaceMixSources(mix.id, 2, 4, ['child'])
      timeline().setClipsLocked([lockedId], true)
      const playback = usePlaybackStore.getState
      const startPlayhead = lockOnReplacement ? 0 : seam
      playback().setCurrentTime(startPlayhead)
      const seekTo = vi.fn((time: number) => playback().setCurrentTime(time))
      vi.spyOn(playerRegistry, 'getAudioPlayerInstance').mockReturnValue({
        seekTo,
      } as unknown as playerRegistry.IAudioPlayer)
      const { container } = render(
        <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />,
      )
      const lane = container.querySelector(`[data-lane="${mix.id}"]`)!
      fireEvent.click(screen.getByRole('button', { name: 'Sources: Microphone' }))
      const handle = screen.getByRole('button', { name: 'Adjust selection end' })
      const releaseX = 488
      const drag = () => {
        fireEvent.pointerDown(handle, { button: 0, clientX: 320 })
        fireEvent.pointerMove(lane, { clientX: releaseX })
      }
      const release = () => {
        fireEvent.pointerUp(lane, { button: 0, clientX: releaseX })
        // Chromium targets the common ancestor of the grip and the release point.
        fireEvent.click(lane, { button: 0, clientX: releaseX, detail: 1 })
      }
      expect(handle.getAttribute('aria-disabled')).toBe(lockOnReplacement ? 'true' : null)
      const { tracks, undoStack } = timeline()
      const originalSelection = useEditorStore.getState().selection
      drag()
      expect(useEditorStore.getState().selection).toEqual(originalSelection)
      release()
      expect(useEditorStore.getState().selection).toEqual(originalSelection)
      expect(playback().currentTime).toBe(startPlayhead)
      expect(seekTo).not.toHaveBeenCalled()
      expect(timeline().tracks).toBe(tracks)
      expect(timeline().undoStack).toBe(undoStack)

      act(() => {
        timeline().setClipsLocked([lockedId], false)
      })
      expect(handle.hasAttribute('aria-disabled')).toBe(false)
      drag()
      expect(useEditorStore.getState().selection).toMatchObject({ start: 2, end: 6.1 })
      release()
      expect(timeline().tracks[0].clips[1].sourceOverrides?.[0].sourceEnd).toBeCloseTo(6.1)
      expect(useEditorStore.getState().selection).toMatchObject({ start: 2, end: 6.1 })
      expect(playback().currentTime).toBe(startPlayhead)
      expect(seekTo).not.toHaveBeenCalled()

      fireEvent.pointerDown(lane, { button: 0, clientX: 560 })
      fireEvent.pointerUp(lane, { button: 0, clientX: 560 })
      fireEvent.click(lane, { button: 0, clientX: 560, detail: 1 })
      expect(seekTo).toHaveBeenCalledExactlyOnceWith(7)
      expect(playback().currentTime).toBe(7)
      expect(useEditorStore.getState().selection).toBeNull()
    },
  )

  it('keeps the stem and replacement when confirmed removal would edit a locked master', async () => {
    const { timeline, mix } = setupMixTracks()
    timeline().setMixLink(mix.id, ['child'])
    timeline().replaceMixSources(mix.id, 2, 4, ['child'])
    timeline().setClipsLocked([mix.clips[0].id], true)
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true
      this.querySelector('button')?.focus()
    }
    HTMLDialogElement.prototype.close = function () {
      this.open = false
    }
    render(<WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />)
    const remove = screen.getByRole('button', { name: 'Remove Microphone' })
    const { tracks, undoStack } = timeline()
    fireEvent.click(remove)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove recording' }))
    })
    expect(timeline().tracks).toBe(tracks)
    expect(timeline().undoStack).toBe(undoStack)
    expect(timeline().clipEditBlock?.reason).toBe('lockedClip')
    act(() => {
      timeline().setClipsLocked([mix.clips[0].id], false)
    })
    fireEvent.click(remove)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove recording' }))
    })

    expect(timeline().tracks).toHaveLength(1)
    expect(timeline().tracks[0].clips[0].sourceOverrides).toEqual([])
  })

  it('clears stale replacement handles when history restores a larger applied interval', () => {
    useTimelineStore.getState().initFromAudioSource(source)
    const mix = useTimelineStore.getState().tracks[0]
    const child = {
      ...mix,
      id: 'child',
      name: 'Child',
      clips: mix.clips.map((clip) => ({ ...clip, id: 'child-clip', trackId: 'child' })),
    }
    const master = {
      ...mix,
      mixLink: { stemTrackIds: ['child'] },
      clips: mix.clips.map((clip) => ({
        ...clip,
        sourceOverrides: [
          { id: 'override', sourceStart: 2, sourceEnd: 4, stemTrackIds: ['child'] },
        ],
      })),
    }
    useTimelineStore.setState({ tracks: [master, child] })
    const { container } = render(
      <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Sources: Child' }))
    expect(container.querySelectorAll('[data-range-handle]')).toHaveLength(2)
    act(() =>
      useTimelineStore.setState({
        tracks: [
          {
            ...master,
            clips: master.clips.map((clip) => ({
              ...clip,
              sourceOverrides: [{ ...clip.sourceOverrides[0], sourceEnd: 5 }],
            })),
          },
          child,
        ],
      }),
    )
    expect(container.querySelectorAll('[data-range-handle]')).toHaveLength(0)
    expect(useEditorStore.getState().selection).toBeNull()
  })

  it('shows a ruler hover guide across lanes and clears it on leave and blur', () => {
    useTimelineStore.getState().initFromAudioSource(source)
    const { container } = render(
      <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />,
    )
    const ruler = container.querySelector('#waveform-timeline')!
    vi.spyOn(ruler, 'getBoundingClientRect').mockReturnValue({
      left: 190,
      top: 20,
      bottom: 48,
      right: 1790,
    } as DOMRect)
    fireEvent.pointerMove(ruler, { clientX: 430, clientY: 30 })
    const guide = container.querySelector('[data-ruler-hover]') as HTMLElement
    expect(guide).not.toBeNull()
    expect(guide.style.left).toBe('240px')
    expect(guide.parentElement).toBe(ruler.parentElement)
    expect(useEditorStore.getState().selection).toBeNull()
    fireEvent.pointerLeave(ruler)
    expect(container.querySelector('[data-ruler-hover]')).toBeNull()
    fireEvent.pointerMove(ruler, { clientX: 450, clientY: 30 })
    fireEvent(window, new Event('blur'))
    expect(container.querySelector('[data-ruler-hover]')).toBeNull()
    vi.restoreAllMocks()
  })

  it('shows a shared time reference with emphasis only on the owning track', () => {
    useTimelineStore.getState().initFromAudioSource(source)
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({ tracks: [track, { ...track, id: 'other', clips: [] }] })
    const { container } = render(
      <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />,
    )
    act(() =>
      useEditorStore
        .getState()
        .setSelection({ origin: 'timeline', trackId: track.id, start: 2, end: 4 }),
    )
    const ruler = container.querySelector('#waveform-timeline')!
    const shared = container.querySelector('[data-range-scope="timeline"]') as HTMLElement
    expect(shared).not.toBeNull()
    expect(shared.parentElement).toBe(ruler.parentElement)
    const active = container.querySelector('[data-range-scope="track"]') as HTMLElement
    expect(active.closest('[data-lane]')?.getAttribute('data-lane')).toBe(track.id)
    expect(active.style.width).toBe(shared.style.width)
    expect(container.querySelectorAll('[data-range-scope="track"]')).toHaveLength(1)
    act(() =>
      useEditorStore
        .getState()
        .setSelection({ origin: 'clip', trackId: track.id, start: 2, end: 4 }),
    )
    expect(container.querySelector('[data-range-selection]')).toBeNull()
  })

  it('keeps the time under the mouse fixed while zooming a scrolled timeline', () => {
    useTimelineStore.getState().initFromAudioSource(source)
    const { container } = render(
      <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />,
    )
    const content = container.querySelector('#waveform-timeline')!.parentElement!
    const viewport = content.parentElement!
    Object.defineProperties(viewport, {
      clientWidth: { value: 800 },
      scrollWidth: { get: () => Math.max(800, Number.parseFloat(content.style.width)) },
    })
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({ left: 190 } as DOMRect)
    fireEvent.click(screen.getByTitle('Zoom in'))
    viewport.scrollLeft = 200
    // At 160 px/s, viewport x=300 points to 3.125 seconds.
    fireEvent.wheel(viewport, { clientX: 490, deltaY: -100 })
    expect(viewport.scrollLeft).toBeCloseTo(300)
    fireEvent.wheel(viewport, { clientX: 490, deltaY: 100 })
    expect(viewport.scrollLeft).toBeCloseTo(200)
    expect(useTimelineStore.getState().undoStack).toHaveLength(0)
    vi.restoreAllMocks()
  })

  it('keeps the audio tail anchored while zooming below fit and extends the ruler into trailing space', () => {
    useTimelineStore.getState().initFromAudioSource(source)
    const { container } = render(
      <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />,
    )
    const ruler = container.querySelector('#waveform-timeline')!
    const content = ruler.parentElement!
    const viewport = content.parentElement!
    Object.defineProperties(viewport, {
      clientWidth: { value: 800 },
      scrollWidth: { get: () => Math.max(800, Number.parseFloat(content.style.width)) },
    })
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({ left: 190 } as DOMRect)
    fireEvent.click(screen.getByTitle('Zoom out'))
    // 9 seconds is at x=540 within the viewport at the 75% overview.
    fireEvent.wheel(viewport, { clientX: 730, deltaY: -100 })
    expect(viewport.scrollLeft).toBeCloseTo(108)
    expect(Number.parseFloat(content.style.width)).toBe(1520)
    // Visible trailing space ends at 12.61s; offscreen ticks are culled.
    expect(ruler.textContent).toContain('12s')
    expect(ruler.textContent).not.toContain('20s')
    // Two wheel events before React commits must accumulate against the padded extent.
    act(() => {
      viewport.dispatchEvent(new WheelEvent('wheel', { clientX: 730, deltaY: -100 }))
      viewport.dispatchEvent(new WheelEvent('wheel', { clientX: 730, deltaY: -100 }))
    })
    expect(viewport.scrollLeft).toBeCloseTo(393.12)
    expect(useTimelineStore.getState().undoStack).toHaveLength(0)
    vi.restoreAllMocks()
  })

  it('derives overview blank time from source metadata when opening moved clips', () => {
    useTimelineStore.getState().initFromAudioSource(source)
    const tracks = useTimelineStore.getState().tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) => ({ ...clip, outputStart: 10 })),
    }))
    useTimelineStore.setState({ tracks })
    const { container } = render(
      <WaveformView duration={20} providersBySource={new Map()} onAddTrack={vi.fn()} />,
    )
    const content = container.querySelector('#waveform-timeline')!.parentElement!
    const viewport = content.parentElement!
    Object.defineProperties(viewport, {
      clientWidth: { value: 800 },
      scrollWidth: { get: () => Math.max(800, Number.parseFloat(content.style.width)) },
    })
    fireEvent.click(screen.getByTitle('Zoom out'))
    // 20s timeline + 10/3s blank, while retaining a full viewport of scroll room.
    expect(Number.parseFloat(content.style.width)).toBeCloseTo(800 + (800 * 20) / (20 + 10 / 3))
    expect((screen.getByTitle('Zoom out') as HTMLButtonElement).disabled).toBe(true)
  })

  it('reuses the provider selected by each clip audioSourceId', () => {
    const clip = {
      id: 'clip-1',
      trackId: 'track-1',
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
      [
        {
          id: 'track-1',
          name: 'One',
          clips: [clip],
          volume: 1,
          muted: false,
          solo: false,
          color: '#f00',
          effects: [],
        },
        {
          id: 'track-2',
          name: 'Two',
          clips: [{ ...clip, id: 'clip-2', trackId: 'track-2' }],
          volume: 1,
          muted: false,
          solo: false,
          color: '#0f0',
          effects: [],
        },
      ],
    )
    const provider: WaveformDataProvider = { readRange: vi.fn(async () => ({ buckets: [] })) }
    render(
      <WaveformView
        duration={10}
        providersBySource={new Map([[source.id, provider]])}
        onAddTrack={vi.fn()}
      />,
    )
    expect(canvasSpy).toHaveBeenCalled()
    expect(canvasSpy.mock.calls.every(([actual]) => actual === provider)).toBe(true)
  })

  it('keeps canonical text selection out of waveform actions even with a stale selected clip', () => {
    const clip = {
      id: 'clip',
      trackId: 'track',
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
      [
        {
          id: 'track',
          name: 'One',
          color: '#cf7ba6',
          volume: 1,
          muted: false,
          solo: false,
          effects: [],
          clips: [clip, { ...clip, id: 'duplicate' }],
        },
      ],
    )
    useTimelineStore.getState().setSelectedClipId('clip')
    useEditorStore
      .getState()
      .setSelection({ origin: 'timeline', trackId: 'track', start: 1, end: 2 })
    useTranscriptStore.getState().setSelectedTranscriptUnitIds(new Set(['canonical-unit']))
    render(<WaveformView duration={5} providersBySource={new Map()} onAddTrack={vi.fn()} />)
    const before = useTimelineStore.getState().tracks
    for (const name of ['Split at playhead', 'Mute', 'Delete selection']) {
      const button = screen.getByRole('button', { name }) as HTMLButtonElement
      expect(button.disabled).toBe(true)
      expect(button.title).toContain('transcript')
      fireEvent.click(button)
    }
    expect(useTimelineStore.getState().tracks).toBe(before)
    act(() => useTranscriptStore.getState().setSelectedTranscriptUnitIds(new Set()))
    fireEvent.click(screen.getByRole('button', { name: 'Delete selection' }))
    expect(useTimelineStore.getState().tracks[0].clips.map((item) => item.id)).toEqual([
      'duplicate',
    ])
    expect(useEditorStore.getState().selection).toBeNull()
    expect(
      (screen.getByRole('button', { name: 'Redact selection' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    act(() =>
      useEditorStore
        .getState()
        .setSelection({ origin: 'timeline', trackId: 'track', start: 1, end: 2 }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Redact selection' }))
    expect(
      useTimelineStore
        .getState()
        .tracks[0].clips.some((item) =>
          item.redactions?.some((r) => r.sourceStart === 1 && r.sourceEnd === 2),
        ),
    ).toBe(true)
  })
  it('transfers keyboard ownership from transcript to an explicitly clicked waveform', () => {
    useTimelineStore.getState().initFromAudioSource(source)
    const transcript = document.createElement('div')
    transcript.contentEditable = 'true'
    transcript.tabIndex = 0
    transcript.textContent = 'selected transcript'
    document.body.append(transcript)
    transcript.focus()
    const range = document.createRange()
    range.selectNodeContents(transcript)
    window.getSelection()!.addRange(range)
    useTranscriptStore.getState().setSelectedTranscriptUnitIds(new Set(['unit']))
    render(
      <>
        <TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />
        <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />
      </>,
    )
    const clip = document.querySelector<HTMLElement>('.waveform-clip')!
    clip.setPointerCapture = vi.fn()
    fireEvent.pointerDown(clip, { pointerId: 1, button: 0, clientX: 5 })
    expect(document.activeElement).toBe(document.querySelector('.audio-panel-view'))
    expect(window.getSelection()!.isCollapsed).toBe(true)
    expect(useTranscriptStore.getState().selectedTranscriptUnitIds.size).toBe(0)
    fireEvent.click(clip)
    fireEvent(document, new Event('selectionchange'))
    expect(useEditorStore.getState().selection).toEqual({
      origin: 'clip',
      trackId: useTimelineStore.getState().tracks[0].id,
      start: 0,
      end: 10,
    })
    transcript.remove()
  })
})

it('identifies Auto Level failures without attributing ordinary routing failures to it', () => {
  const open = vi.fn()
  const status = (autoLevel: boolean) => (
    <WaveformPreparationStatus
      display={{ autoLevel, failed: true, updating: false }}
      onOpenEffects={open}
    />
  )
  const { rerender } = render(status(true))
  expect(screen.getByRole('alert').textContent).toBe('Auto Level · Waveform update failed')
  fireEvent.click(screen.getByRole('button', { name: 'Open Effects' }))
  expect(open).toHaveBeenCalledOnce()
  rerender(status(false))
  expect(screen.getByRole('alert').textContent).toBe('Waveform update failed')
  expect(screen.queryByRole('button')).toBeNull()
})
