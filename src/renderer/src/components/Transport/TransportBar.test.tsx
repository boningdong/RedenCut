// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AudioSourceId, Track } from '@shared/ProjectTypes'
import { TransportBar } from './TransportBar'
import { useEditorStore } from '../../stores/editor.store'
import { useTimelineStore } from '../../stores/TimelineStore'
import { useEffect } from 'react'
import { usePlaybackStore } from '../../stores/PlaybackStore'
import { PlaybackTimelineAdapter } from '../../audio/PlaybackTimelineAdapter'
import { setAudioPlayerInstance, type RenderAudioPlayer } from '@shared/PlayerTypes'

beforeEach(() => {
  useEditorStore.getState().reset()
  useTimelineStore.getState().reset()
  usePlaybackStore.getState().reset()
})
afterEach(() => {
  cleanup()
  setAudioPlayerInstance(null)
})

it('reflects actual edit history and restores timeline clips with undo and redo', () => {
  const track: Track = {
    id: 'track',
    name: 'Voice',
    color: '#a393ee',
    volume: 1,
    muted: false,
    solo: false,
    effects: [],
    clips: [
      {
        id: 'clip',
        trackId: 'track',
        audioSourceId: 'source' as AudioSourceId,
        sourceStart: 0,
        sourceEnd: 10,
        outputStart: 0,
        gain: 1,
        muted: false,
        effects: [],
      },
    ],
  }
  useTimelineStore.setState({ tracks: [track], selectedClipId: 'clip' })
  render(<TransportBar />)
  const undo = screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement
  const redo = screen.getByRole('button', { name: 'Redo' }) as HTMLButtonElement
  expect(undo.disabled).toBe(true)
  expect(redo.disabled).toBe(true)
  act(() => useTimelineStore.getState().splitAt(5))
  expect(useTimelineStore.getState().tracks[0].clips).toHaveLength(2)
  expect(undo.disabled).toBe(false)
  fireEvent.click(undo)
  expect(useTimelineStore.getState().tracks[0].clips).toHaveLength(1)
  expect(undo.disabled).toBe(true)
  expect(redo.disabled).toBe(false)
  fireEvent.click(redo)
  expect(useTimelineStore.getState().tracks[0].clips).toHaveLength(2)
  expect(redo.disabled).toBe(true)
})

it('disables playback when the timeline has no audio', () => {
  render(<TransportBar />)
  expect((screen.getByRole('button', { name: 'Play' }) as HTMLButtonElement).disabled).toBe(true)
  expect(
    (screen.getByRole('button', { name: /jump to time/i }) as HTMLButtonElement).disabled,
  ).toBe(true)
})

it('selects the counter value and uses the live output clock when Return commits a relative jump', () => {
  usePlaybackStore.getState().setDuration(25, 20)
  usePlaybackStore.getState().setCurrentTime(8, 5)
  usePlaybackStore.getState().setPlaying(true)
  const getOutputCurrentTime = vi.fn(() => 9.125)
  const seekToOutputTime = vi.fn(() => 15.25)
  setAudioPlayerInstance({
    getOutputDuration: () => 20,
    getOutputCurrentTime,
    seekToOutputTime,
  } as unknown as RenderAudioPlayer)
  render(<TransportBar />)
  fireEvent.click(screen.getByRole('button', { name: /current time: 00:05\.00/i }))
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Jump to time' })
  expect(document.activeElement).toBe(field)
  expect(field.selectionStart).toBe(0)
  expect(field.selectionEnd).toBe(field.value.length)

  fireEvent.change(field, { target: { value: '+1.125s' } })
  act(() => usePlaybackStore.getState().setCurrentTime(11, 8))
  expect(field.value).toBe('+1.125s')
  expect(getOutputCurrentTime).not.toHaveBeenCalled()
  fireEvent.keyDown(field, { key: 'Enter', repeat: true })
  expect(seekToOutputTime).not.toHaveBeenCalled()
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(seekToOutputTime).toHaveBeenCalledExactlyOnceWith(10.25)
  expect(usePlaybackStore.getState().timelineRevealRequest).toEqual({ time: 15.25 })
  expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /jump to time/i }))
})

it('retains rejected drafts and discards them on Escape and blur without seeking or revealing', () => {
  usePlaybackStore.getState().setDuration(20)
  usePlaybackStore.getState().setCurrentTime(5)
  const seekToOutputTime = vi.fn(() => 0)
  setAudioPlayerInstance({
    getOutputDuration: () => 20,
    getOutputCurrentTime: () => 5,
    seekToOutputTime,
  } as unknown as RenderAudioPlayer)
  render(<TransportBar />)
  const button = () => screen.getByRole('button', { name: /jump to time/i })
  const textbox = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Jump to time' })
  fireEvent.click(button())
  fireEvent.change(textbox(), { target: { value: '1:60' } })
  fireEvent.keyDown(textbox(), { key: 'Enter' })
  expect(textbox().value).toBe('1:60')
  expect(screen.getByRole('status').textContent).toContain('Enter a time')
  fireEvent.change(textbox(), { target: { value: '-5.001s' } })
  fireEvent.keyDown(textbox(), { key: 'Enter' })
  expect(textbox().value).toBe('-5.001s')
  expect(screen.getByRole('status').textContent).toContain('outside playback range')
  expect(document.activeElement).toBe(textbox())
  fireEvent.keyDown(textbox(), { key: 'Escape' })
  expect(document.activeElement).toBe(button())

  fireEvent.click(button())
  expect(textbox().value).toBe('00:05.00')
  fireEvent.change(textbox(), { target: { value: '12' } })
  const settings = screen.getByRole('button', { name: 'Settings' })
  act(() => settings.focus())
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(document.activeElement).toBe(settings)
  expect(seekToOutputTime).not.toHaveBeenCalled()
  expect(usePlaybackStore.getState().timelineRevealRequest).toBeNull()
})

it('does not carry a time draft into a replacement project', () => {
  usePlaybackStore.getState().setDuration(20)
  render(<TransportBar />)
  fireEvent.click(screen.getByRole('button', { name: /jump to time/i }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '12' } })
  act(() => useTimelineStore.getState().reset())
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.getByRole('button', { name: /current time: 00:00\.00/i })).toBeTruthy()
})

it('refreshes edited output duration after a paused settings change at timeline zero', () => {
  const tracks: Track[] = [
    {
      id: 't',
      name: 'Voice',
      color: '#fff',
      volume: 1,
      muted: false,
      solo: false,
      effects: [],
      clips: [
        {
          id: 'c',
          trackId: 't',
          audioSourceId: 's' as AudioSourceId,
          gain: 1,
          muted: false,
          effects: [],
          sourceStart: 0,
          sourceEnd: 2,
          outputStart: 0,
          redactions: [
            {
              id: 'r',
              sourceStart: 0.8,
              sourceEnd: 1.04,
              crossfade: { enabled: true, durationMs: 30, curve: 'linear' },
            },
          ],
        },
      ],
    },
  ]
  const raw = {
    getCurrentTime: () => 0,
    setTracks: () => {},
    setPlaybackMode: () => {},
    seekTo: () => {},
  } as unknown as RenderAudioPlayer
  const player = new PlaybackTimelineAdapter(raw)
  useTimelineStore.setState({ tracks })
  player.setTracks(tracks)
  player.setPlaybackMode('edited')
  setAudioPlayerInstance(player)
  usePlaybackStore.getState().setDuration(2, player.getOutputDuration())
  const stop = player.onDurationChange((duration) =>
    usePlaybackStore.getState().setDuration(duration, player.getOutputDuration()),
  )
  // App deliberately publishes tracks after rendering; the transport must subscribe
  // to output-clock updates instead of sampling the previous plan during rendering.
  function AppLike() {
    const currentTracks = useTimelineStore((s) => s.tracks)
    useEffect(() => player.setTracks(currentTracks), [currentTracks])
    return <TransportBar />
  }
  const view = render(<AppLike />)
  try {
    expect(view.container.querySelector('.transport-time small')?.textContent).toBe('/ 00:01.73')
    act(() =>
      useTimelineStore.getState().updateRedactionCrossfade('c', 'r', {
        enabled: true,
        durationMs: 60,
        curve: 'linear',
      }),
    )
    expect(player.getOutputDuration()).toBe(1.7)
    expect(view.container.querySelector('.transport-time small')?.textContent).toBe('/ 00:01.70')
  } finally {
    stop()
    setAudioPlayerInstance(null)
  }
})

it('starts in Preview Mode and lets listeners toggle it off and back on', () => {
  render(<TransportBar />)
  const preview = screen.getByRole('button', { name: 'Preview Mode' })
  expect(preview.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(preview)
  expect(preview.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(preview)
  expect(preview.getAttribute('aria-pressed')).toBe('true')
})

it('switches both clock values without seeking and follows every Preview transition', () => {
  usePlaybackStore.getState().setDuration(13.5, 10.5)
  usePlaybackStore.getState().setCurrentTime(9, 6)
  const seekTo = vi.fn()
  const seekToOutputTime = vi.fn()
  const playPause = vi.fn()
  setAudioPlayerInstance({ seekTo, seekToOutputTime, playPause } as unknown as RenderAudioPlayer)
  const view = render(<TransportBar />)
  const selector = () => screen.getByRole('button', { name: /active\. Show/i })
  const counter = () => screen.getByRole('button', { name: /jump to time/i })
  const preview = screen.getByRole('button', { name: 'Preview Mode' })
  const expectClock = (basis: string, position: string, total: string) => {
    expect(selector().getAttribute('aria-label')).toMatch(new RegExp(`^${basis} active`))
    expect(counter().textContent).toBe(position)
    expect(view.container.querySelector('.transport-time small')?.textContent).toBe(`/ ${total}`)
  }

  expectClock('Playback Time', '00:06.00', '00:10.50')
  fireEvent.click(screen.getByText('P', { exact: true }))
  expectClock('Edit Time', '00:09.00', '00:13.50')
  fireEvent.click(screen.getByText('E', { exact: true }))
  expectClock('Playback Time', '00:06.00', '00:10.50')
  expect(preview.getAttribute('aria-pressed')).toBe('true')
  expect(seekTo).not.toHaveBeenCalled()
  expect(seekToOutputTime).not.toHaveBeenCalled()
  expect(playPause).not.toHaveBeenCalled()
  expect(usePlaybackStore.getState().timelineRevealRequest).toBeNull()
  expect(useEditorStore.getState().isDirty).toBe(false)

  fireEvent.click(preview)
  act(() => {
    usePlaybackStore.getState().setDuration(13.5)
    usePlaybackStore.getState().setCurrentTime(9)
  })
  expectClock('Edit Time', '00:09.00', '00:13.50')
  fireEvent.click(selector())
  expectClock('Playback Time', '00:09.00', '00:13.50')
  expect(preview.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(preview)
  expect(selector().getAttribute('aria-label')).toBe('Playback Time active. Show Edit Time')
  fireEvent.click(selector())
  fireEvent.click(preview)
  expect(selector().getAttribute('aria-label')).toBe('Edit Time active. Show Playback Time')
  fireEvent.click(preview)
  expect(selector().getAttribute('aria-label')).toBe('Playback Time active. Show Edit Time')
})

it('seeds a playback draft and uses playback bounds while showing Edit Time', () => {
  usePlaybackStore.getState().setDuration(13.5, 10.5)
  usePlaybackStore.getState().setCurrentTime(9, 6)
  const seekToOutputTime = vi.fn(() => 10)
  setAudioPlayerInstance({
    getOutputDuration: () => 10.5,
    getOutputCurrentTime: () => 6,
    seekToOutputTime,
  } as unknown as RenderAudioPlayer)
  render(<TransportBar />)
  fireEvent.click(screen.getByRole('button', { name: 'Playback Time active. Show Edit Time' }))
  const counter = () => screen.getByRole('button', { name: /jump to time \(playback time\)/i })
  expect(counter().textContent).toBe('00:09.00')
  fireEvent.click(counter())
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Jump to playback time' })
  expect(field.value).toBe('00:06.00')
  expect(field.selectionStart).toBe(0)
  expect(field.selectionEnd).toBe(field.value.length)
  expect(screen.getByRole('status').textContent).toContain('Jump to Playback Time')
  fireEvent.change(field, { target: { value: '12' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(screen.getByRole('status').textContent).toContain('outside playback range')
  expect(seekToOutputTime).not.toHaveBeenCalled()
  fireEvent.change(field, { target: { value: '7' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(seekToOutputTime).toHaveBeenCalledExactlyOnceWith(7)
  expect(usePlaybackStore.getState().timelineRevealRequest).toEqual({ time: 10 })
  expect(document.activeElement).toBe(counter())
})

it('announces preparation until ready and clears it when the project resets', () => {
  render(<TransportBar />)
  act(() => usePlaybackStore.getState().setPreparing(true))
  expect(screen.getByRole('status').textContent).toContain('Preparing audio')
  act(() => usePlaybackStore.getState().reset())
  expect(screen.queryByRole('status')).toBeNull()
})
