// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Track } from '@shared/ProjectTypes'
import { TranscriptPanel } from './TranscriptPanel'
import { useTimelineStore } from '../../stores/TimelineStore'
import { useTranscriptStore } from '../../stores/transcript.store'
import { usePlaybackStore } from '../../stores/PlaybackStore'
import { togglePlayback } from '../../actions/PlaybackActions'
import * as redactions from '@shared/ClipRedactions'
import * as wordClipState from '../../utils/wordClipState'
vi.mock('../../actions/PlaybackActions', () => ({ togglePlayback: vi.fn(async () => {}) }))
const track: Track = {
  id: 'track',
  name: 'Voice',
  volume: 1,
  muted: false,
  solo: false,
  color: '#cf7ba6',
  effects: [],
  clips: [
    {
      id: 'clip',
      trackId: 'track',
      audioSourceId: 'source' as never,
      sourceStart: 0,
      sourceEnd: 2,
      outputStart: 0,
      muted: false,
      redactions: [{ id: 'r', sourceStart: 0, sourceEnd: 1 }],
      gain: 1,
      effects: [],
    },
  ],
}
beforeEach(() => {
  useTimelineStore.getState().reset()
  useTranscriptStore.getState().reset()
  usePlaybackStore.getState().reset()
  useTimelineStore.setState({ tracks: [track] })
  useTranscriptStore.setState({
    words: [{ id: 'word', text: 'Hello', start: 0, end: 1, muted: false, trackId: 'track' }],
    visibleTrackIds: ['track'],
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})
it('strikes clip redactions even at the playhead, but never treats ordinary track mute as redaction', () => {
  render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
  expect(screen.getByText('Hello').style.textDecoration).toBe('line-through')
  act(() =>
    useTimelineStore.setState({
      tracks: [
        {
          ...track,
          muted: true,
          clips: track.clips.map((clip) => ({ ...clip, muted: false, redactions: [] })),
        },
      ],
    }),
  )
  expect(screen.getByText('Hello').style.textDecoration).not.toBe('line-through')
})
it('uses shared redaction-aware playback for Space on legacy text', () => {
  render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
  fireEvent.keyDown(screen.getByRole('region', { name: 'Transcript' }), { key: ' ', code: 'Space' })
  expect(togglePlayback).toHaveBeenCalledOnce()
})

it('reuses legacy coverage across metadata history and refreshes it after an overlay edit', () => {
  const timeline = useTimelineStore.getState
  const clip = {
    ...track.clips[0],
    sourceStart: 0.5,
    redactions: [
      { id: 'touch', sourceStart: 1, sourceEnd: 1.25 },
      { id: 'leading', sourceStart: 0, sourceEnd: 0.8 },
      { id: 'overlap', sourceStart: 0.75, sourceEnd: 1 },
    ],
  }
  useTimelineStore.setState({
    tracks: [
      {
        ...track,
        clips: [
          clip,
          { ...clip, id: 'second', sourceStart: 2, sourceEnd: 3, outputStart: 2, redactions: [] },
        ],
      },
    ],
  })
  useTranscriptStore.setState({
    words: [
      { id: 'full', text: 'Full', start: 0.5, end: 1.25 + 5e-10 },
      { id: 'partial', text: 'Partial', start: 1, end: 1.5 },
      { id: 'touch', text: 'Touch', start: 1.25, end: 1.5 },
      { id: 'second', text: 'Second', start: 2, end: 2.5 },
    ].map((word) => ({ ...word, muted: false, trackId: 'track' })),
  })
  const project = vi.spyOn(wordClipState, 'getWordClipStates')
  const ranges = vi.spyOn(redactions, 'clipRedactionRanges')
  try {
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    expect(project).toHaveBeenCalledTimes(1)
    expect(ranges).toHaveBeenCalledTimes(2)
    const states = () => {
      const { results } = project.mock
      return Object.fromEntries(
        results[results.length - 1].value as ReturnType<typeof wordClipState.getWordClipStates>,
      )
    }
    expect(states()).toEqual({
      full: 'redacted',
      partial: 'partially-redacted',
      touch: 'normal',
      second: 'normal',
    })
    const ids = ['clip', 'second']
    act(() => expect(timeline().groupClips(ids)).toBe(true))
    const group = timeline().tracks[0].clips[0].group!
    act(() => expect(timeline().changeClipGroup(group.id, 'Voice')).toBe(true))
    act(() => expect(timeline().changeClipGroup(group.id, null)).toBe(true))
    act(() => expect(timeline().setClipsLocked(ids, true)).toBe(true))
    act(() => expect(timeline().setClipsLocked(ids, false)).toBe(true))
    act(() => {
      void timeline().undo()
    })
    act(() => {
      void timeline().redo()
    })
    expect(project).toHaveBeenCalledTimes(1)
    expect(ranges).toHaveBeenCalledTimes(2)
    act(() => timeline().removeRedaction('clip', 'touch'))
    expect(project).toHaveBeenCalledTimes(2)
    expect(ranges).toHaveBeenCalledTimes(4)
    expect(states()).toEqual({
      full: 'partially-redacted',
      partial: 'normal',
      touch: 'normal',
      second: 'normal',
    })
    act(() => {
      void timeline().undo()
    })
    expect(ranges).toHaveBeenCalledTimes(6)
    expect(screen.getByText('Full').style.textDecoration).toBe('line-through')
  } finally {
    project.mockRestore()
    ranges.mockRestore()
  }
})
