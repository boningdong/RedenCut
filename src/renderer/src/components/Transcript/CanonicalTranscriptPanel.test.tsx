import { WaveformView } from '../Waveform/WaveformView'
// @vitest-environment jsdom

import React from 'react'
import type { TranscriptUnitId, AcousticEditUnitId } from '@shared/speech.types'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEditorStore } from '../../stores/editor.store'
import { useTimelineStore } from '../../stores/TimelineStore'
import { useTranscriptStore } from '../../stores/transcript.store'
import { usePlaybackStore } from '../../stores/PlaybackStore'
import { setAudioPlayerInstance } from '@shared/PlayerTypes'
import { TranscriptPanel } from './TranscriptPanel'
import { useSpeechBatchStore } from '../../stores/speechBatch.store'
import { useLocaleStore } from '../../stores/locale.store'
import * as transcriptProjection from '../../domain/transcriptProjection'

const sourceId = '550e8400-e29b-41d4-a716-446655440000'
const timeline = useTimelineStore.getState

function selectSpeech() {
  const word = document.querySelector('[data-unit-id="speech"]')!
  const range = document.createRange()
  range.selectNodeContents(word)
  window.getSelection()!.removeAllRanges()
  window.getSelection()!.addRange(range)
  return word
}

function redactSelection() {
  fireEvent.keyDown(screen.getByTestId('canonical-transcript'), { code: 'Delete', key: 'Delete' })
}

describe('canonical transcript editability', () => {
  beforeEach(() => {
    useLocaleStore.setState({ resolvedLocale: 'en' })
    useSpeechBatchStore.getState().reset()
    usePlaybackStore.getState().reset()
    useEditorStore.getState().reset()
    useTimelineStore.getState().reset()
    useTranscriptStore.getState().reset()
    useTimelineStore.setState({
      tracks: [
        {
          id: 'track',
          name: 'Track',
          volume: 1,
          muted: false,
          solo: false,
          color: '#fff',
          effects: [],
          clips: [
            {
              id: 'clip',
              trackId: 'track',
              audioSourceId: sourceId as never,
              sourceStart: 0,
              sourceEnd: 2,
              outputStart: 0,
              gain: 1,
              muted: true,
              effects: [],
            },
          ],
        },
      ],
    })
    useTranscriptStore.getState().loadAnalyses([
      {
        audioSourceId: sourceId,
        analysisRevisionId: 'revision',
        transcript: {
          id: 'transcript',
          revision: 1,
          mode: 'best-effort-verbatim',
          provenance: {},
          units: [
            { id: 'speech', text: '觉', kind: 'speech' },
            { id: 'punctuation', text: '。', kind: 'punctuation' },
            { id: 'unaligned', text: '嗯', kind: 'speech' },
          ],
        },
        alignment: {
          validation: { version: 1, method: 'audio-evidence' },
          id: 'alignment',
          transcriptArtifactId: 'transcript',
          transcriptRevision: 1,
          provenance: {},
          acousticEditUnits: [
            {
              id: 'acoustic',
              transcriptUnitIds: ['speech'],
              audioSourceId: sourceId,
              sourceStart: 0.5,
              sourceEnd: 1,
              granularity: 'character',
            },
          ],
        },
        diarization: { id: 'diarization', provenance: {}, turns: [] },
        speakerAttribution: {
          analysisRevisionId: 'revision',
          alignmentArtifactId: 'alignment',
          diarizationArtifactId: 'diarization',
          attributions: [],
          provenance: {},
        },
        speakers: [],
        speakerLabelOverrides: [],
      } as never,
    ])
  })

  it.each(['continuous', 'speakers'] as const)(
    'keeps inline controls out of copied text and redaction ownership in %s mode',
    async (mode) => {
      const transcript = useTranscriptStore.getState()
      const [analysis] = transcript.analyses
      const prefix = { id: 'prefix' as TranscriptUnitId, text: '先', kind: 'speech' as const }
      transcript.loadAnalyses([
        {
          ...analysis,
          transcript: { ...analysis.transcript, units: [prefix, ...analysis.transcript.units] },
          alignment: {
            ...analysis.alignment,
            acousticEditUnits: [
              {
                ...analysis.alignment.acousticEditUnits[0],
                id: 'prefix-timed' as AcousticEditUnitId,
                transcriptUnitIds: [prefix.id],
                sourceStart: 0,
                sourceEnd: 0.5,
              },
              ...analysis.alignment.acousticEditUnits,
            ],
          },
        },
      ])
      transcript.setDisplayMode(mode)
      const [track] = useTimelineStore.getState().tracks
      const clip = { ...track.clips[0], muted: false }
      useTimelineStore.setState({
        tracks: [{ ...track, clips: [clip, { ...clip, id: 'duplicate', outputStart: 5 }] }],
      })
      render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
      const first = document.querySelectorAll('[data-unit-id="prefix"]')[1]
      const next = document.querySelectorAll('[data-unit-id="speech"]')[1]
      const range = document.createRange()
      range.setStartBefore(first)
      range.setEndAfter(next)
      window.getSelection()?.addRange(range)
      const copied = window.getSelection()?.toString()
      act(() => {
        useTimelineStore.getState().addBookmarks('timeline', 5.75)
      })

      const marker = next.previousElementSibling!
      expect(marker.classList.contains('bookmark-inline')).toBe(true)
      expect(marker.getAttribute('contenteditable')).toBe('false')
      expect(next.contains(marker)).toBe(false)
      expect(window.getSelection()?.toString()).toBe(copied)
      fireEvent.contextMenu(next)
      fireEvent.click(screen.getByRole('menuitem', { name: 'Redact selection' }))
      expect(useTimelineStore.getState().tracks[0].clips[0].redactions ?? []).toHaveLength(0)
      expect(useTimelineStore.getState().tracks[0].clips[1].redactions).toMatchObject([
        { sourceStart: 0, sourceEnd: 1 },
      ])
      await act(() => useTimelineStore.getState().undo())
      expect(useTimelineStore.getState().tracks[0].clips[1].redactions ?? []).toHaveLength(0)
    },
  )

  it.each(['continuous', 'speakers'] as const)(
    'adds a fixed bookmark after a %s word seek',
    (mode) => {
      useTranscriptStore.getState().setDisplayMode(mode)
      useEditorStore.setState({ session: {} as never })
      const seekTo = vi.fn((time: number) => usePlaybackStore.getState().setCurrentTime(time))
      setAudioPlayerInstance({
        seekTo,
        getCurrentTime: () => usePlaybackStore.getState().currentTime,
      } as never)
      render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
      const word = document.querySelector('[data-unit-id="speech"]')!
      fireEvent.click(word)
      expect(seekTo).toHaveBeenCalledWith(0.5)
      const host = screen.getByTestId('canonical-transcript')
      for (const options of [{ isComposing: true }, { repeat: true }, { ctrlKey: true }])
        fireEvent.keyDown(host, { code: 'KeyB', key: 'b', ...options })
      expect(useTimelineStore.getState().timelineBookmarks).toHaveLength(0)
      fireEvent.keyDown(host, { code: 'KeyB', key: 'b' })
      expect(useTimelineStore.getState().timelineBookmarks).toMatchObject([{ time: 0.5 }])
      expect(word.textContent).toBe('觉')
    },
  )

  it('keeps the empty legacy gutter and places an in-flow mark beside a timed legacy word', () => {
    useTranscriptStore.getState().loadAnalyses([])
    const { container } = render(
      <TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />,
    )
    const rail = container.querySelector('.bookmark-gutter-rail')!
    expect(rail).not.toBeNull()
    expect(rail.children.length).toBe(0)
    act(() => {
      useTranscriptStore.getState().toggleTrackVisibility('track')
      useTranscriptStore
        .getState()
        .setWords([
          { id: 'old-word', text: 'Old text', start: 0.5, end: 1, muted: false, trackId: 'track' },
        ])
      useTimelineStore.getState().addBookmarks('timeline', 0.75)
    })
    const word = screen.getByText('Old text')
    expect(word.previousElementSibling?.classList.contains('bookmark-inline')).toBe(true)
    expect(container.querySelector('.bookmark-gutter-rail')).toBe(rail)
  })

  it.each(['canonical', 'legacy'] as const)(
    'does not cancel input in an inline bookmark editor from the %s transcript',
    (view) => {
      if (view === 'legacy') {
        const transcript = useTranscriptStore.getState()
        transcript.loadAnalyses([])
        transcript.toggleTrackVisibility('track')
        transcript.setWords([
          { id: 'old-word', text: 'Old text', start: 0.5, end: 1, muted: false, trackId: 'track' },
        ])
      }
      useTimelineStore.getState().addBookmarks('timeline', 0.75)
      const geometry = vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(0, 0, 640, 480))
      try {
        const { container } = render(
          <TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />,
        )
        const host = container.querySelector<HTMLElement>('[contenteditable="true"]')!
        const marker = host.querySelector('.bookmark-inline')!
        fireEvent.contextMenu(marker)
        fireEvent.click(screen.getByRole('menuitem', { name: 'Edit bookmark' }))
        const label = screen.getByRole('textbox', { name: 'Label' })
        const description = screen.getByRole('textbox', { name: 'Description' })
        expect(host.contains(label)).toBe(false)
        for (const field of [label, description]) {
          // React's beforeinput fallback in jsdom derives character input from keypress.
          expect(fireEvent.keyPress(field, { key: 'b', charCode: 98, which: 98 })).toBe(true)
          expect(fireEvent.paste(field)).toBe(true)
          expect(fireEvent.drop(field)).toBe(true)
        }
        expect(fireEvent.keyPress(host, { key: 'b', charCode: 98, which: 98 })).toBe(false)
        if (view === 'canonical') {
          expect(fireEvent.paste(host)).toBe(false)
          expect(fireEvent.drop(host)).toBe(false)
        }
      } finally {
        geometry.mockRestore()
      }
    },
  )

  it('redacts selected text from its context menu and restores that overlay from the text', () => {
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const word = selectSpeech()
    act(() => expect(timeline().setClipsLocked(['clip'], true)).toBe(true))
    redactSelection()
    expect(timeline().clipEditBlock?.reason).toBe('lockedClip')
    expect(timeline().tracks[0].clips[0].redactions).toBeUndefined()
    expect(timeline().undoStack).toHaveLength(1)
    act(() => expect(timeline().setClipsLocked(['clip'], false)).toBe(true))
    fireEvent.contextMenu(word)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Redact selection' }))
    expect(useTimelineStore.getState().tracks[0].clips[0].redactions).toMatchObject([
      { sourceStart: 0.5, sourceEnd: 1 },
    ])
    fireEvent.contextMenu(word)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove redact' }))
    expect(useTimelineStore.getState().tracks[0].clips[0].redactions ?? []).toHaveLength(0)
  })

  it('targets the current overlay when its ID changes without a visible word change', () => {
    const [track] = timeline().tracks
    const withEdit = (id: string) => [
      {
        ...track,
        clips: [
          { ...track.clips[0], muted: false, redactions: [{ id, sourceStart: 0.5, sourceEnd: 1 }] },
        ],
      },
    ]
    useTimelineStore.setState({ tracks: withEdit('old') })
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const word = document.querySelector('[data-unit-id="speech"]')!
    act(() => useTimelineStore.setState({ tracks: withEdit('new') }))
    expect(document.querySelector('[data-unit-id="speech"]')).toBe(word)
    fireEvent.contextMenu(word)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove redact' }))
    expect(timeline().tracks[0].clips[0].redactions ?? []).toHaveLength(0)
  })

  it('reuses the projection for clip metadata and reprojects on real edits and Undo/Redo', () => {
    const [track] = timeline().tracks
    const clip = { ...track.clips[0], muted: false }
    useTimelineStore.setState({
      tracks: [{ ...track, clips: [clip, { ...clip, id: 'second', outputStart: 8 }] }],
    })
    const project = vi.spyOn(transcriptProjection, 'projectTranscript')
    try {
      render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
      const snapshot = () => {
        const { results } = project.mock
        return results[results.length - 1].value as ReturnType<
          typeof transcriptProjection.projectTranscript
        >
      }
      const speech = () => snapshot().units.filter(({ unit }) => unit.id === 'speech')
      const original = snapshot()
      const initialCalls = project.mock.calls.length
      const ids = ['clip', 'second']
      act(() => expect(timeline().groupClips(ids)).toBe(true))
      const group = timeline().tracks[0].clips[0].group!
      act(() => expect(timeline().changeClipGroup(group.id, 'Conversation')).toBe(true))
      act(() => expect(timeline().changeClipGroup(group.id, null)).toBe(true))
      act(() => expect(timeline().setClipsLocked(ids, true)).toBe(true))
      expect(timeline().tracks[0].clips.every(({ locked }) => locked)).toBe(true)
      act(() => expect(timeline().setClipsLocked(ids, false)).toBe(true))
      act(() => {
        void timeline().undo()
      })
      act(() => {
        void timeline().redo()
      })
      expect(project).toHaveBeenCalledTimes(initialCalls)
      expect(snapshot()).toBe(original)

      act(() => timeline().moveClip('second', 10))
      expect(speech().map(({ outputStart }) => outputStart)).toEqual([0.5, 10.5])
      act(() => {
        void timeline().undo()
      })
      expect(speech().map(({ outputStart }) => outputStart)).toEqual([0.5, 8.5])
      act(() => {
        void timeline().redo()
      })
      expect(speech()[1].outputStart).toBe(10.5)
      act(() => timeline().setClipMuted('second', true))
      expect(speech()[1]).toMatchObject({ muted: true, redaction: 'none' })
      act(() => {
        void timeline().undo()
      })
      expect(speech()[1].muted).toBe(false)

      const [analysis] = useTranscriptStore.getState().analyses
      act(() =>
        useTranscriptStore.getState().loadAnalyses([
          {
            ...analysis,
            analysisRevisionId: 'new-revision' as typeof analysis.analysisRevisionId,
          },
        ]),
      )
      expect(speech()[1].analysis.analysisRevisionId).toBe('new-revision')
    } finally {
      project.mockRestore()
    }
  })

  it('dismisses an open transcript menu on a group edit without reviving it on Undo', () => {
    const [track] = timeline().tracks
    const clip = {
      ...track.clips[0],
      redactions: [{ id: 'overlay', sourceStart: 0.5, sourceEnd: 1 }],
    }
    useTimelineStore.setState({
      tracks: [{ ...track, clips: [clip, { ...track.clips[0], id: 'second', outputStart: 8 }] }],
    })
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const word = document.querySelector('[data-unit-id="speech"]')!
    fireEvent.contextMenu(word)
    const staleItem = screen.getByRole('menuitem', { name: 'Remove redact' })
    act(() => expect(timeline().groupClips(['clip', 'second'])).toBe(true))
    expect(screen.queryByRole('menuitem', { name: 'Remove redact' })).toBeNull()
    fireEvent.click(staleItem)
    expect(timeline().tracks[0].clips[0].redactions).toEqual(clip.redactions)
    expect(timeline().undoStack).toHaveLength(1)
    act(() => {
      void timeline().undo()
    })
    expect(screen.queryByRole('menuitem', { name: 'Remove redact' })).toBeNull()

    act(() => expect(timeline().setClipsLocked(['clip'], true)).toBe(true))
    fireEvent.contextMenu(word)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove redact' }))
    expect(timeline().clipEditBlock?.reason).toBe('lockedClip')
    expect(timeline().tracks[0].clips[0].redactions).toEqual(clip.redactions)
    expect(timeline().undoStack).toHaveLength(1)
    act(() => expect(timeline().setClipsLocked(['clip'], false)).toBe(true))
    fireEvent.contextMenu(word)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove redact' }))
    expect(timeline().tracks[0].clips[0].redactions).toEqual([])
    expect(timeline().undoStack).toHaveLength(3)
  })

  it.each(['group', 'lock', 'unlock'] as const)(
    'confirms a pending acoustic edit against the live timeline after %s',
    (change) => {
      const [track] = timeline().tracks
      const clip = { ...track.clips[0], muted: false }
      useTimelineStore.setState({
        tracks: [{ ...track, clips: [clip, { ...clip, id: 'second', outputStart: 8 }] }],
      })
      const transcript = useTranscriptStore.getState()
      const [analysis] = transcript.analyses
      const [word] = analysis.transcript.units
      const other = { ...word, id: 'other' as TranscriptUnitId, text: 'B' }
      transcript.loadAnalyses([
        {
          ...analysis,
          transcript: { ...analysis.transcript, units: [word, other] },
          alignment: {
            ...analysis.alignment,
            acousticEditUnits: [
              {
                ...analysis.alignment.acousticEditUnits[0],
                transcriptUnitIds: [word.id, other.id],
              },
            ],
          },
        },
      ])
      if (change === 'unlock') expect(timeline().setClipsLocked(['clip'], true)).toBe(true)
      render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
      selectSpeech()
      redactSelection()
      const confirm = screen.getByRole('button', { name: 'Confirm redaction' })
      act(() => {
        if (change === 'group') expect(timeline().groupClips(['clip', 'second'])).toBe(true)
        else expect(timeline().setClipsLocked(['clip'], change === 'lock')).toBe(true)
      })
      const previous = timeline().undoStack
      fireEvent.click(confirm)
      expect(screen.queryByRole('button', { name: 'Confirm redaction' })).toBeNull()
      const [first, second] = timeline().tracks[0].clips
      expect(second.redactions).toBeUndefined()
      if (change === 'lock') {
        expect(timeline().clipEditBlock?.reason).toBe('lockedClip')
        expect(timeline().undoStack).toBe(previous)
        expect(first.redactions).toBeUndefined()
      } else {
        expect(first.redactions).toMatchObject([{ sourceStart: 0.5, sourceEnd: 1 }])
        expect(timeline().undoStack).toHaveLength(previous.length + 1)
        act(() => {
          void timeline().undo()
        })
        expect(timeline().tracks[0].clips[0].redactions).toBeUndefined()
      }
    },
  )

  it('removes replacement transcript redaction from the master while preserving child edits', () => {
    const track = useTimelineStore.getState().tracks[0]
    const child = {
      ...track,
      id: 'child',
      name: 'Child',
      clips: [
        {
          ...track.clips[0],
          id: 'child-clip',
          trackId: 'child',
          redactions: [{ id: 'child-redact', sourceStart: 0, sourceEnd: 2 }],
        },
      ],
    }
    const master = {
      ...track,
      mixLink: { stemTrackIds: ['child'] },
      clips: [
        {
          ...track.clips[0],
          sourceOverrides: [
            { id: 'replacement', sourceStart: 0, sourceEnd: 2, stemTrackIds: ['child'] },
          ],
          redactions: [{ id: 'master-redact', sourceStart: 0.5, sourceEnd: 1 }],
        },
      ],
    }
    useTimelineStore.setState({ tracks: [master, child] })
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    fireEvent.contextMenu(document.querySelector('[data-unit-id="speech"]')!)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove redact' }))
    expect(useTimelineStore.getState().tracks[0].clips[0].redactions ?? []).toHaveLength(0)
    expect(useTimelineStore.getState().tracks[1].clips[0].redactions).toEqual(
      child.clips[0].redactions,
    )
    void act(() => useTimelineStore.getState().undo())
    expect(useTimelineStore.getState().tracks[0].clips[0].redactions).toEqual(
      master.clips[0].redactions,
    )
  })

  it('reuses Mix occurrences through lock edits and refreshes them when routing changes', () => {
    const [track] = timeline().tracks
    const master = {
      ...track,
      mixLink: { stemTrackIds: ['stem'] },
      clips: [
        {
          ...track.clips[0],
          muted: false,
          sourceOverrides: [
            { id: 'replacement', sourceStart: 0, sourceEnd: 2, stemTrackIds: ['stem'] },
          ],
        },
      ],
    }
    const stem = {
      ...track,
      id: 'stem',
      clips: [
        {
          ...track.clips[0],
          id: 'stem-clip',
          trackId: 'stem',
          redactions: [{ id: 'stem-overlay', sourceStart: 0, sourceEnd: 2 }],
        },
      ],
    }
    useTimelineStore.setState({ tracks: [master, stem] })
    const project = vi.spyOn(transcriptProjection, 'projectTranscript')
    try {
      render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
      act(() => expect(timeline().setClipsLocked(['clip'], true)).toBe(true))
      selectSpeech()
      redactSelection()
      expect(timeline().clipEditBlock?.reason).toBe('lockedClip')
      expect(timeline().undoStack).toHaveLength(1)
      expect(timeline().tracks[0].clips[0].redactions).toBeUndefined()
      act(() => expect(timeline().setClipsLocked(['clip'], false)).toBe(true))
      expect(project).toHaveBeenCalledTimes(1)
      redactSelection()
      expect(timeline().tracks[0].clips[0].redactions).toMatchObject([
        { sourceStart: 0.5, sourceEnd: 1 },
      ])
      expect(timeline().tracks[1].clips[0]).toEqual(stem.clips[0])
      act(() => {
        void timeline().undo()
      })

      const speechTrack = () =>
        document.querySelector('[data-unit-id="speech"]')?.getAttribute('data-track-id')
      expect(speechTrack()).toBe('stem')
      act(() => expect(timeline().restoreMixSources('track', 0, 2)).toBe(true))
      expect(speechTrack()).toBe('track')
      act(() => {
        void timeline().undo()
      })
      expect(speechTrack()).toBe('stem')
    } finally {
      project.mockRestore()
    }
  })

  it('lists overlapping redactions and removes only the chosen overlay in that occurrence', () => {
    const track = useTimelineStore.getState().tracks[0]
    const clip = {
      ...track.clips[0],
      redactions: [
        { id: 'first', sourceStart: 0.5, sourceEnd: 0.8 },
        { id: 'second', sourceStart: 0.7, sourceEnd: 1 },
      ],
    }
    useTimelineStore.setState({
      tracks: [{ ...track, clips: [clip, { ...clip, id: 'duplicate', outputStart: 5 }] }],
    })
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    fireEvent.contextMenu(document.querySelectorAll('[data-unit-id="speech"]')[1])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove redact 5.50–5.80 s' }))
    expect(useTimelineStore.getState().tracks[0].clips[0].redactions).toHaveLength(2)
    expect(useTimelineStore.getState().tracks[0].clips[1].redactions).toEqual([
      { id: 'second', sourceStart: 0.7, sourceEnd: 1 },
    ])
    void act(() => useTimelineStore.getState().undo())
    expect(useTimelineStore.getState().tracks[0].clips[1].redactions).toHaveLength(2)
  })

  // This checks render counts, not latency; constructing 6000 DOM units is slower on CI.
  it.each([3, 6000])(
    'does not re-render %i transcript units for track-volume changes',
    (count) => {
      if (count > 3) {
        const track = useTimelineStore.getState().tracks[0]
        useTimelineStore.setState({
          tracks: [{ ...track, clips: [{ ...track.clips[0], sourceEnd: 3600 }] }],
        })
        const analysis = useTranscriptStore.getState().analyses[0]
        const units = Array.from({ length: count }, (_, i) => ({
          ...analysis.transcript.units[0],
          id: `unit-${i}` as TranscriptUnitId,
        }))
        useTranscriptStore.getState().loadAnalyses([
          {
            ...analysis,
            transcript: { ...analysis.transcript, units },
            alignment: {
              ...analysis.alignment,
              acousticEditUnits: units.map((u, i) => ({
                ...analysis.alignment.acousticEditUnits[0],
                id: `acoustic-${i}` as AcousticEditUnitId,
                transcriptUnitIds: [u.id],
                sourceStart: i * 0.6,
                sourceEnd: i * 0.6 + 0.4,
              })),
            },
          },
        ])
      }
      const committed = vi.fn()
      render(
        <React.Profiler id="transcript" onRender={committed}>
          <TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />
        </React.Profiler>,
      )
      committed.mockClear()
      for (let i = 0; i < 20; i++)
        act(() => useTimelineStore.getState().updateTrack('track', { volume: i / 20 }))
      expect(committed.mock.calls.length).toBe(0)
      act(() => useTimelineStore.getState().updateTrack('track', { muted: true }))
      expect(committed.mock.calls.length).toBeGreaterThan(0)
      expect(useTimelineStore.getState().tracks[0].volume).toBe(0.95)
    },
    20_000,
  )

  it.each(['idle', 'running', 'cancelled', 'failed', 'complete'] as const)(
    'shows timing review only inside successful completion details: %s',
    (state) => {
      if (state !== 'idle' && state !== 'running') {
        useSpeechBatchStore.getState().finish({
          sourceCount: 1,
          completedCount: state === 'complete' ? 1 : 0,
          reusedCount: 0,
          cancelled: state === 'cancelled',
          failures:
            state === 'failed'
              ? [
                  {
                    audioSourceId: sourceId as never,
                    displayName: 'Voice.wav',
                    phase: 'text',
                    error: { reason: 'operation-failed' },
                  },
                ]
              : [],
        })
      }
      render(
        <TranscriptPanel
          onGenerate={vi.fn()}
          isGenerating={state === 'running'}
          generatingStatus={null}
        />,
      )
      if (state !== 'complete') {
        expect(screen.queryByText(/Needs review/)).toBeNull()
        return
      }
      expect(screen.getByText('Analysis complete')).toBeTruthy()
      expect(screen.queryByRole('note')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Details' }))
      expect(screen.getByRole('note').textContent).toContain('Needs review')
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss result' }))
      expect(screen.queryByText(/Needs review/)).toBeNull()
    },
  )

  it('offers transient follow and jump feedback without seeking or changing modes', () => {
    vi.useFakeTimers()
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const follow = screen.getByRole('button', { name: 'Follow playback' })
    const jump = screen.getByRole('button', { name: 'Jump to playhead' })
    expect(follow.getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.mouseEnter(follow)
    void act(() => vi.advanceTimersByTime(599))
    expect(screen.queryByRole('tooltip')).toBeNull()
    void act(() => vi.advanceTimersByTime(1))
    expect(screen.getByRole('tooltip').textContent).toBe('Follow playback')
    fireEvent.click(follow)
    expect(follow.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('Follow playback: On')).toBeTruthy()
    void act(() => vi.advanceTimersByTime(2000))
    expect(screen.queryByText('Follow playback: On')).toBeNull()
    fireEvent.click(jump)
    expect(screen.getByText('No transcript at the current position')).toBeTruthy()
    expect(usePlaybackStore.getState().currentTime).toBe(0)
    expect(follow.getAttribute('aria-pressed')).toBe('true')
    void act(() => vi.advanceTimersByTime(2000))
    expect(screen.queryByText('No transcript at the current position')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Continuous text' }))
    expect(follow.getAttribute('aria-pressed')).toBe('true')
    fireEvent.wheel(screen.getByTestId('canonical-transcript'), { deltaY: 30 })
    expect(follow.getAttribute('aria-pressed')).toBe('false')
    act(() => useTranscriptStore.getState().reset())
    expect(useTranscriptStore.getState().followPlayback).toBe(false)
    vi.useRealTimers()
  })

  it('announces a successful paused jump for 1.2 seconds without changing playback', () => {
    vi.useFakeTimers()
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [{ ...track, clips: [{ ...track.clips[0], muted: false }] }],
    })
    usePlaybackStore.getState().setCurrentTime(0.75)
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const viewport = screen
      .getByTestId('canonical-transcript')
      .closest<HTMLDivElement>('.bookmark-transcript-scroll')!
    const unit = document.querySelector('[data-unit-id="speech"]')!
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 400,
      height: 400,
    } as DOMRect)
    vi.spyOn(unit, 'getBoundingClientRect').mockReturnValue({
      top: 600,
      bottom: 620,
      height: 20,
    } as DOMRect)
    const scroll = vi.fn()
    viewport.scrollTo = scroll
    fireEvent.click(screen.getByRole('button', { name: 'Jump to playhead' }))
    expect(scroll).toHaveBeenCalledWith({ top: 410, behavior: 'smooth' })
    expect(screen.getByRole('status').textContent).toBe('Jumped to current playback position')
    expect(usePlaybackStore.getState().currentTime).toBe(0.75)
    expect(usePlaybackStore.getState().isPlaying).toBe(false)
    expect(useTranscriptStore.getState().followPlayback).toBe(false)
    void act(() => vi.advanceTimersByTime(2000))
    expect(screen.queryByText('Jumped to current playback position')).toBeNull()
    vi.useRealTimers()
  })

  it('keeps toolbar controls mounted and puts unassigned speech in the speaker tag row', () => {
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const manage = screen.getByRole('button', { name: 'Manage people' }) as HTMLButtonElement
    const modes = screen.getByRole('group', { name: 'Transcript display' })
    const unassigned = screen.getByRole('button', { name: 'Show Unassigned speaker' })
    expect(unassigned.closest('.identity-tags')).not.toBeNull()
    fireEvent.click(manage)
    expect(screen.getByRole('complementary', { name: 'Manage people' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Continuous text' }))
    expect(screen.getByRole('button', { name: 'Manage people' })).toBe(manage)
    expect(manage.disabled).toBe(true)
    expect(screen.queryByRole('complementary', { name: 'Manage people' })).toBeNull()
    expect(screen.getByRole('group', { name: 'Transcript display' })).toBe(modes)
    expect(screen.queryByRole('button', { name: 'Show Unassigned speaker' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'By speaker' }))
    expect(manage.disabled).toBe(false)
    expect(screen.queryByRole('complementary', { name: 'Manage people' })).toBeNull()
  })

  it('shows hidden text in continuous mode and restores speaker filters on switching back', () => {
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    fireEvent.click(screen.getByRole('button', { name: 'Show Unassigned speaker' }))
    expect(document.querySelector('[data-unit-id="speech"]')).toBeNull()
    const tracks = useTimelineStore.getState().tracks
    fireEvent.click(screen.getByRole('button', { name: 'Continuous text' }))
    expect(document.querySelector('[data-unit-id="speech"]')).toBeTruthy()
    expect(document.querySelector('.transcript-speaker')).toBeNull()
    expect(useTimelineStore.getState().tracks).toBe(tracks)
    fireEvent.click(screen.getByRole('button', { name: 'By speaker' }))
    expect(document.querySelector('[data-unit-id="speech"]')).toBeNull()
  })

  it('updates playback highlighting without rerendering a long transcript or disturbing selection', () => {
    const analysis = useTranscriptStore.getState().analyses[0]
    let textReads = 0
    const units = Array.from({ length: 2000 }, (_, index) => ({
      id: `word-${index}` as TranscriptUnitId,
      kind: 'speech' as const,
      get text() {
        textReads++
        return '字'
      },
    }))
    useTranscriptStore.getState().loadAnalyses([
      {
        ...analysis,
        transcript: { ...analysis.transcript, units },
        alignment: {
          ...analysis.alignment,
          acousticEditUnits: units.map((unit, index) => ({
            ...analysis.alignment.acousticEditUnits[0],
            id: `acoustic-${index}` as AcousticEditUnitId,
            transcriptUnitIds: [unit.id],
            sourceStart: index,
            sourceEnd: index + 0.5,
          })),
        },
      },
    ])
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [{ ...track, clips: [{ ...track.clips[0], muted: false, sourceEnd: 2000 }] }],
    })
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const first = document.querySelector('[data-unit-id="word-0"]')!
    const second = document.querySelector('[data-unit-id="word-1"]')!
    const range = document.createRange()
    range.setStart(first.firstChild!, 0)
    range.setEnd(second.firstChild!, 1)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    textReads = 0

    for (let tick = 1; tick <= 20; tick++) {
      act(() => usePlaybackStore.getState().setCurrentTime(tick / 100))
    }
    act(() => usePlaybackStore.getState().setCurrentTime(1000.25))
    expect(document.querySelector('[data-playing="true"]')?.getAttribute('data-unit-id')).toBe(
      'word-1000',
    )
    act(() => usePlaybackStore.getState().setCurrentTime(0.25))
    expect(first.getAttribute('data-playing')).toBe('true')
    act(() => usePlaybackStore.getState().setCurrentTime(0.5))
    expect(document.querySelectorAll('[data-playing="true"]')).toHaveLength(0)
    expect(window.getSelection()?.toString()).toBe('字字')
    expect(document.querySelector('[data-unit-id="word-0"]')).toBe(first)
    // Only words entering/leaving the playhead may need their display content again.
    expect(textReads).toBeLessThan(50)
  })

  it('hides recognized people without timeline clips from management', () => {
    const analysis = useTranscriptStore.getState().analyses[0]
    const detached = {
      ...analysis,
      audioSourceId: 'detached' as never,
      speakers: [
        {
          id: 'guest' as never,
          analysisRevisionId: analysis.analysisRevisionId,
          diarizationLabel: 'SPEAKER_00',
          defaultDisplayName: 'Detached guest',
        },
      ],
    }
    useTranscriptStore.getState().loadAnalyses([analysis, detached])
    render(<TranscriptPanel onGenerate={() => {}} isGenerating={false} generatingStatus={null} />)
    fireEvent.click(screen.getByRole('button', { name: 'Manage people' }))
    expect(screen.queryByRole('button', { name: 'Edit Detached guest' })).toBeNull()
  })
  afterEach(() => {
    cleanup()
    useLocaleStore.setState({ resolvedLocale: 'en' })
    setAudioPlayerInstance(null)
    window.getSelection()?.removeAllRanges()
  })

  it('filters unassigned speech explicitly and distinguishes all hidden from an empty timeline', () => {
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const toggle = screen.getByRole('button', { name: 'Show Unassigned speaker' })
    expect(document.querySelector('[data-unit-id="speech"]')).toBeTruthy()
    fireEvent.click(toggle)
    expect(document.querySelector('[data-unit-id="speech"]')).toBeNull()
    expect(screen.getByText('All speakers hidden')).toBeTruthy()
    fireEvent.click(toggle)
    expect(document.querySelector('[data-unit-id="speech"]')).toBeTruthy()
  })

  it('keeps pending text visible when identified speakers are hidden', () => {
    const analysis = useTranscriptStore.getState().analyses[0]
    useTranscriptStore.getState().loadAnalyses([
      {
        ...analysis,
        diarizationStatus: 'pending',
        speakers: [
          {
            id: 'speaker' as never,
            analysisRevisionId: analysis.analysisRevisionId,
            diarizationLabel: 'SPEAKER_00',
            defaultDisplayName: 'Guest',
          },
        ],
      },
    ])
    useTranscriptStore.getState().toggleSpeakerVisibility(`${sourceId}:revision:speaker`)
    render(
      <TranscriptPanel
        onGenerate={vi.fn()}
        isGenerating
        generatingStatus={{ stage: 'diarizing' }}
      />,
    )
    expect(document.querySelector('[data-unit-id="speech"]')).toBeTruthy()
    expect(screen.queryByText('All speakers hidden')).toBeNull()
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByText(/Text ready to edit/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show Unassigned speaker' }))
    expect(screen.getByText('All speakers hidden')).toBeTruthy()
  })

  it('keeps old text readable but prevents seek and redaction until timing is validated', () => {
    const analysis = useTranscriptStore.getState().analyses[0]
    const legacy = { ...analysis, alignment: { ...analysis.alignment, validation: undefined } }
    useTranscriptStore.getState().loadAnalyses([legacy])
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [{ ...track, clips: track.clips.map((c) => ({ ...c, muted: false })) }],
    })
    const seekTo = vi.fn()
    setAudioPlayerInstance({ seekTo } as never)
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const speech = document.querySelector('[data-unit-id="speech"]')!
    expect(speech.textContent).toBe('觉')
    expect(speech.getAttribute('data-acoustic-editable')).toBe('false')
    fireEvent.click(speech)
    expect(seekTo).not.toHaveBeenCalled()
    const range = document.createRange()
    range.selectNodeContents(speech)
    window.getSelection()?.addRange(range)
    fireEvent.keyDown(screen.getByTestId('canonical-transcript'), { code: 'Delete', key: 'Delete' })
    expect(screen.queryByRole('button', { name: 'Confirm redaction' })).toBeNull()
    expect(useTimelineStore.getState().tracks[0].clips[0].muted).toBe(false)
  })

  it('renders a complete named Generate action in both locales without changing the track', () => {
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [
        {
          ...track,
          name: '<My guest>',
          clips: track.clips.map((clip) => ({ ...clip, audioSourceId: 'missing-source' as never })),
        },
      ],
    })
    const generate = vi.fn()
    render(<TranscriptPanel onGenerate={generate} isGenerating={false} generatingStatus={null} />)
    const button = screen.getByRole('button', { name: 'Generate' })
    act(() => useLocaleStore.setState({ resolvedLocale: 'zh-CN' }))
    expect(screen.getByRole('button', { name: '生成' })).toBe(button)
    fireEvent.click(button)
    fireEvent.change(screen.getByLabelText('处理范围'), { target: { value: track.id } })
    expect(screen.getByRole('option', { name: 'T1 · <My guest>' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '开始处理' }))
    expect(generate).toHaveBeenCalledWith(track.id)
    expect(useTimelineStore.getState().tracks[0].name).toBe('<My guest>')
  })

  it('visually distinguishes editable speech, punctuation, and unaligned speech consistently', () => {
    useTimelineStore.setState({
      tracks: useTimelineStore.getState().tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => ({
          ...clip,
          redactions: [{ id: 'r', sourceStart: clip.sourceStart, sourceEnd: clip.sourceEnd }],
        })),
      })),
    })
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const speech = document.querySelector('[data-unit-id="speech"]') as HTMLElement
    const punctuation = document.querySelector('[data-unit-id="punctuation"]') as HTMLElement
    const unaligned = document.querySelector('[data-unit-id="unaligned"]') as HTMLElement
    expect(speech.dataset.acousticEditable).toBe('true')
    expect(speech.style.textDecoration).toBe('line-through')
    expect(punctuation.dataset.acousticEditable).toBe('false')
    expect(punctuation.style.textDecoration).not.toBe('line-through')
    expect(unaligned.dataset.acousticEditable).toBe('false')
    expect(unaligned.title).toContain('Use the waveform')
    expect(screen.queryByRole('button', { name: 'Sync to playhead' })).toBeNull()
  })

  it('dims track-muted speech without marking it redacted', () => {
    const original = useTimelineStore.getState().tracks[0]
    const mutedTrack = {
      ...original,
      muted: true,
      clips: original.clips.map((clip) => ({ ...clip, muted: false })),
    }
    useTimelineStore.setState({ tracks: [mutedTrack] })
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const speech = document.querySelector('[data-unit-id="speech"]') as HTMLElement
    expect(speech.style.textDecoration).not.toBe('line-through')
    expect(speech.style.opacity).toBe('0.5')
    act(() => useTimelineStore.setState({ tracks: [{ ...mutedTrack, clips: original.clips }] }))
    expect(speech.style.textDecoration).not.toBe('line-through')
    expect(speech.style.opacity).toBe('0.5')
  })

  it('assigns stable per-speaker colors without underlining inactive text', () => {
    const analysis = useTranscriptStore.getState().analyses[0]
    useTranscriptStore.getState().loadAnalyses([
      {
        ...analysis,
        transcript: {
          ...analysis.transcript,
          units: [
            { id: 'speaker-a-1', text: '你', kind: 'speech' },
            { id: 'speaker-a-2', text: '好', kind: 'speech' },
            { id: 'speaker-b-1', text: '嗯', kind: 'speech' },
            { id: 'unattributed', text: '好', kind: 'speech' },
          ],
        },
        alignment: {
          validation: { version: 1, method: 'audio-evidence' },
          ...analysis.alignment,
          acousticEditUnits: [
            {
              id: 'acoustic-a-1',
              transcriptUnitIds: ['speaker-a-1'],
              audioSourceId: sourceId,
              sourceStart: 0.1,
              sourceEnd: 0.3,
              granularity: 'character',
            },
            {
              id: 'acoustic-a-2',
              transcriptUnitIds: ['speaker-a-2'],
              audioSourceId: sourceId,
              sourceStart: 0.3,
              sourceEnd: 0.5,
              granularity: 'character',
            },
            {
              id: 'acoustic-b-1',
              transcriptUnitIds: ['speaker-b-1'],
              audioSourceId: sourceId,
              sourceStart: 0.5,
              sourceEnd: 0.7,
              granularity: 'character',
            },
            {
              id: 'acoustic-unattributed',
              transcriptUnitIds: ['unattributed'],
              audioSourceId: sourceId,
              sourceStart: 0.7,
              sourceEnd: 0.9,
              granularity: 'character',
            },
          ],
        },
        speakerAttribution: {
          ...analysis.speakerAttribution,
          attributions: [
            {
              acousticEditUnitId: 'acoustic-a-1',
              speakerId: 'speaker-a',
              ambiguous: false,
            },
            {
              acousticEditUnitId: 'acoustic-a-2',
              speakerId: 'speaker-a',
              ambiguous: false,
            },
            {
              acousticEditUnitId: 'acoustic-b-1',
              speakerId: 'speaker-b',
              ambiguous: false,
            },
          ],
        },
        speakers: [
          { id: 'speaker-a', diarizationLabel: 'SPEAKER_00', defaultDisplayName: 'Speaker 1' },
          { id: 'speaker-b', diarizationLabel: 'SPEAKER_01', defaultDisplayName: 'Speaker 2' },
        ],
      } as never,
    ])

    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const speakerA1 = document.querySelector('[data-unit-id="speaker-a-1"]') as HTMLElement
    const speakerA2 = document.querySelector('[data-unit-id="speaker-a-2"]') as HTMLElement
    const speakerB = document.querySelector('[data-unit-id="speaker-b-1"]') as HTMLElement
    const unattributed = document.querySelector('[data-unit-id="unattributed"]') as HTMLElement

    act(() => {
      const track = useTimelineStore.getState().tracks[0]
      useTimelineStore.setState({ tracks: [track, { ...track, id: 'empty', clips: [] }] })
    })
    const colorA = speakerA1.style.getPropertyValue('--track-color')
    expect(colorA).not.toBe('')
    expect(speakerA2.style.getPropertyValue('--track-color')).toBe(colorA)
    expect(speakerB.style.getPropertyValue('--track-color')).not.toBe(colorA)
    expect(unattributed.style.getPropertyValue('--track-color')).toBe('')
    expect(speakerA1.style.borderBottomStyle).toBe('')
  })
  it('renders both duplicate occurrences and generates a missing track from the header', () => {
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [
        {
          ...track,
          clips: [...track.clips, { ...track.clips[0], id: 'duplicate', outputStart: 8 }],
        },
        {
          ...track,
          id: 'missing',
          name: 'Guest',
          clips: [
            { ...track.clips[0], id: 'guest', audioSourceId: 'other' as never, trackId: 'missing' },
          ],
        },
      ],
    })
    const generate = vi.fn()
    render(<TranscriptPanel onGenerate={generate} isGenerating={false} generatingStatus={null} />)
    expect(document.querySelectorAll('[data-unit-id="speech"]')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
    fireEvent.change(screen.getByLabelText('Tracks to process'), { target: { value: 'missing' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start processing' }))
    expect(generate).toHaveBeenCalledWith('missing')
    act(() => useTimelineStore.getState().removeClip('duplicate'))
    expect(document.querySelectorAll('[data-unit-id="speech"]')).toHaveLength(1)
  })
  it('offers a local Read / Align switch only for audible overlapping tracks', () => {
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [
        { ...track, clips: track.clips.map((c) => ({ ...c, muted: false })) },
        {
          ...track,
          id: 'guest',
          name: 'Guest',
          clips: track.clips.map((c) => ({
            ...c,
            id: 'guest-clip',
            trackId: 'guest',
            muted: false,
          })),
        },
      ],
    })
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    expect(screen.getByRole('button', { name: 'Align' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Align' }))
    expect(screen.getByRole('button', { name: 'Align' }).getAttribute('aria-pressed')).toBe('true')
    act(() => useTimelineStore.getState().updateTrack('guest', { muted: true }))
    expect(screen.queryByRole('button', { name: 'Align' })).toBeNull()
  })
  it('reveals offscreen transcript seeks at the current zoom without following ordinary playback', () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    )
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [
        { ...track, clips: track.clips.map((clip) => ({ ...clip, muted: false, outputStart: 8 })) },
      ],
    })
    setAudioPlayerInstance({
      seekTo: (time: number) => usePlaybackStore.getState().setCurrentTime(time),
    } as never)
    render(
      <>
        <TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />
        <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />
      </>,
    )
    const content = document.querySelector('#waveform-timeline')!.parentElement!
    const viewport = content.parentElement!
    Object.defineProperties(viewport, {
      clientWidth: { value: 800 },
      scrollWidth: { get: () => Number.parseFloat(content.style.width) },
    })
    fireEvent.click(screen.getByTitle('Zoom in'))
    viewport.scrollLeft = 0
    const zoomedWidth = content.style.width
    const word = document.querySelector('[data-unit-id="speech"]')!
    window.getSelection()?.removeAllRanges()
    fireEvent.click(word)
    // Output 8.5s at 160px/s is centered in the 800px viewport.
    expect(viewport.scrollLeft).toBe(960)
    expect(content.style.width).toBe(zoomedWidth)
    expect(usePlaybackStore.getState().isPlaying).toBe(false)
    viewport.scrollLeft = 1000
    fireEvent.click(word)
    expect(viewport.scrollLeft).toBe(1000)
    viewport.scrollLeft = 0
    fireEvent.click(word)
    expect(viewport.scrollLeft).toBe(960)
    act(() => usePlaybackStore.getState().setCurrentTime(0))
    expect(viewport.scrollLeft).toBe(960)
    // Drag selection must not navigate or scroll.
    viewport.scrollLeft = 0
    const range = document.createRange()
    range.selectNodeContents(word)
    window.getSelection()?.addRange(range)
    fireEvent.click(word)
    expect(viewport.scrollLeft).toBe(0)
    expect(usePlaybackStore.getState().currentTime).toBe(0)
    // Seeking toward the beginning reveals a target to the left, clamped at zero.
    window.getSelection()?.removeAllRanges()
    act(() =>
      useTimelineStore.setState({
        tracks: [{ ...track, clips: track.clips.map((clip) => ({ ...clip, muted: false })) }],
      }),
    )
    viewport.scrollLeft = 1000
    fireEvent.click(document.querySelector('[data-unit-id="speech"]')!)
    expect(viewport.scrollLeft).toBe(0)
    vi.unstubAllGlobals()
  })

  it('seeks the clicked duplicate output time and highlights simultaneous tracks', () => {
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [
        { ...track, clips: track.clips.map((c) => ({ ...c, muted: false, outputStart: 8 })) },
        {
          ...track,
          id: 'guest',
          clips: track.clips.map((c) => ({
            ...c,
            id: 'guest',
            trackId: 'guest',
            muted: false,
            outputStart: 8,
          })),
        },
      ],
    })
    const seekTo = vi.fn()
    setAudioPlayerInstance({ seekTo } as never)
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    window.getSelection()?.removeAllRanges()
    fireEvent.click(document.querySelector('[data-track-id="guest"][data-unit-id="speech"]')!)
    expect(seekTo).toHaveBeenCalledWith(8.5)
    act(() => usePlaybackStore.getState().setCurrentTime(8.75))
    expect(document.querySelectorAll('[data-playing="true"]')).toHaveLength(2)
    act(() => usePlaybackStore.getState().setCurrentTime(9))
    expect(document.querySelectorAll('[data-playing="true"]')).toHaveLength(0)
  })
  it('deletes only the selected duplicate occurrence and recomputes through undo and redo', () => {
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [
        {
          ...track,
          clips: [
            { ...track.clips[0], muted: false },
            { ...track.clips[0], id: 'duplicate', muted: false, outputStart: 8 },
          ],
        },
      ],
    })
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const selected = document.querySelectorAll('[data-unit-id="speech"]')[1]
    const range = document.createRange()
    range.selectNodeContents(selected)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    fireEvent.keyDown(screen.getByTestId('canonical-transcript'), {
      key: 'Backspace',
      code: 'Backspace',
    })
    expect(useTimelineStore.getState().tracks[0].clips.find((c) => c.id === 'clip')?.muted).toBe(
      false,
    )
    expect(
      useTimelineStore
        .getState()
        .tracks[0].clips.flatMap((c) =>
          (c.redactions ?? []).map((r) => c.outputStart + r.sourceStart - c.sourceStart),
        ),
    ).toEqual([8.5])
    void act(() => useTimelineStore.getState().undo())
    expect(useTimelineStore.getState().tracks[0].clips).toHaveLength(2)
    void act(() => useTimelineStore.getState().redo())
    expect(document.querySelectorAll('[data-unit-id="speech"]')).toHaveLength(2)
  })
  it('rejects a native selection spanning tracks without muting either track', () => {
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [
        { ...track, clips: track.clips.map((c) => ({ ...c, muted: false })) },
        {
          ...track,
          id: 'guest',
          clips: track.clips.map((c) => ({ ...c, id: 'guest', trackId: 'guest', muted: false })),
        },
      ],
    })
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const spans = document.querySelectorAll('[data-unit-id="speech"]')
    const range = document.createRange()
    range.setStart(spans[0].firstChild!, 0)
    range.setEnd(spans[1].firstChild!, 1)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    fireEvent.keyDown(screen.getByTestId('canonical-transcript'), {
      key: 'Backspace',
      code: 'Backspace',
    })
    expect(screen.getByRole('status').textContent).toContain('continuous audio range on one track')
    expect(screen.queryByRole('button', { name: 'Confirm redaction' })).toBeNull()
    expect(useTimelineStore.getState().tracks.every((t) => t.clips.every((c) => !c.muted))).toBe(
      true,
    )
  })
  it('preserves native Space activation for the local mode controls', () => {
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [
        { ...track, clips: track.clips.map((c) => ({ ...c, muted: false })) },
        {
          ...track,
          id: 'guest',
          clips: track.clips.map((c) => ({ ...c, id: 'guest', trackId: 'guest', muted: false })),
        },
      ],
    })
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    expect(
      fireEvent.keyDown(screen.getByRole('button', { name: 'Align' }), { key: ' ', code: 'Space' }),
    ).toBe(true)
  })
  it('keeps untimed punctuation in its attributed speaker paragraph', () => {
    const analysis = useTranscriptStore.getState().analyses[0]
    useTranscriptStore.getState().loadAnalyses([
      {
        ...analysis,
        speakers: [{ id: 'speaker-a', defaultDisplayName: 'Host', diarizationLabel: 'A' }],
        speakerAttribution: {
          ...analysis.speakerAttribution,
          attributions: [
            { acousticEditUnitId: 'acoustic', speakerId: 'speaker-a', ambiguous: false },
          ],
        },
      } as never,
    ])
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const speech = document.querySelector('[data-unit-id="speech"]')!,
      punctuation = document.querySelector('[data-unit-id="punctuation"]')!
    expect(speech.closest('.transcript-paragraph')).toBe(
      punctuation.closest('.transcript-paragraph'),
    )
    expect(punctuation.getAttribute('data-speaker-id')).toBeNull()
  })
  it('rejects a pending acoustic confirmation after reopening the same project in a new workspace', () => {
    useEditorStore.setState({ session: { workspaceToken: 'first' } as never })
    const analysis = useTranscriptStore.getState().analyses[0]
    useTranscriptStore.getState().loadAnalyses([
      {
        ...analysis,
        transcript: {
          ...analysis.transcript,
          units: [
            { id: 'speech', text: 'A', kind: 'speech' },
            { id: 'other', text: 'B', kind: 'speech' },
          ],
        },
        alignment: {
          validation: { version: 1, method: 'audio-evidence' },
          ...analysis.alignment,
          acousticEditUnits: [
            { ...analysis.alignment.acousticEditUnits[0], transcriptUnitIds: ['speech', 'other'] },
          ],
        },
      } as never,
    ])
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [{ ...track, clips: track.clips.map((c) => ({ ...c, muted: false })) }],
    })
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const range = document.createRange()
    range.selectNodeContents(document.querySelector('[data-unit-id="speech"]')!)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    fireEvent.keyDown(screen.getByTestId('canonical-transcript'), {
      key: 'Backspace',
      code: 'Backspace',
    })
    act(() => useEditorStore.setState({ session: { workspaceToken: 'second' } as never }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm redaction' }))
    expect(useTimelineStore.getState().tracks[0].clips.every((c) => !c.muted)).toBe(true)
    expect(screen.getByRole('status').textContent).toContain('changed')
  })
  it('discloses uncertain attribution for timed speech in Continuous text and still seeks', () => {
    const transcript = useTranscriptStore.getState()
    const [analysis] = transcript.analyses
    transcript.loadAnalyses([
      {
        ...analysis,
        speakerAttribution: {
          ...analysis.speakerAttribution!,
          attributions: [{ acousticEditUnitId: 'acoustic', ambiguous: true }],
        },
      } as never,
    ])
    transcript.setDisplayMode('continuous')
    const seekTo = vi.fn()
    setAudioPlayerInstance({ seekTo } as never)
    try {
      render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
      const word = screen.getByText('觉')
      window.getSelection()?.removeAllRanges()
      fireEvent.pointerOver(word)
      expect(word.title).toBe('Speaker uncertain · same-track separation unavailable')
      fireEvent.click(word)
      expect(seekTo).toHaveBeenCalledWith(0.5)
    } finally {
      setAudioPlayerInstance(null)
    }
  })

  it.each(['continuous', 'speakers'] as const)(
    'clears pending redaction highlighting on retained text when a split replaces its clip in %s',
    (mode) => {
      const transcript = useTranscriptStore.getState()
      const [analysis] = transcript.analyses
      transcript.loadAnalyses([
        {
          ...analysis,
          transcript: {
            ...analysis.transcript,
            units: [
              analysis.transcript.units[0],
              { id: 'second' as TranscriptUnitId, text: '好', kind: 'speech' },
            ],
          },
          alignment: {
            ...analysis.alignment,
            acousticEditUnits: [
              {
                ...analysis.alignment.acousticEditUnits[0],
                transcriptUnitIds: ['speech', 'second'] as TranscriptUnitId[],
              },
            ],
          },
        },
      ])
      transcript.setDisplayMode(mode)
      useTimelineStore.getState().setSelectedClipId('clip')
      render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
      const word = screen.getByText('觉')
      const expandedWord = screen.getByText('好')
      const selection = window.getSelection()!
      selection.removeAllRanges()
      const range = document.createRange()
      range.selectNodeContents(word)
      selection.addRange(range)
      fireEvent.keyDown(screen.getByTestId('canonical-transcript'), {
        key: 'Delete',
        code: 'Delete',
      })
      const confirm = screen.getByRole('button', { name: 'Confirm redaction' })
      expect(word.style.background).toBe('var(--color-warning-muted)')
      expect(expandedWord.style.background).toBe('var(--color-warning-muted)')

      selection.removeAllRanges()
      act(() => useTimelineStore.getState().splitAt(1.5))
      const { clips } = useTimelineStore.getState().tracks[0]
      expect(clips).toHaveLength(2)
      expect(clips.every((clip) => clip.id !== 'clip')).toBe(true)
      expect(screen.getByText('觉')).toBe(word)
      expect(screen.getByText('好')).toBe(expandedWord)
      expect(word.style.background).toBe('')
      expect(expandedWord.style.background).toBe('')

      fireEvent.click(confirm)
      expect(screen.getByRole('status').textContent).toContain('changed')
      expect(
        useTimelineStore.getState().tracks[0].clips.every((clip) => !clip.redactions?.length),
      ).toBe(true)
    },
  )
  it('keeps native text selection while publishing a highlight to its waveform track', () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    )
    render(
      <>
        <TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />
        <WaveformView duration={2} providersBySource={new Map()} onAddTrack={vi.fn()} />
      </>,
    )
    const range = document.createRange()
    range.selectNodeContents(document.querySelector('[data-unit-id="speech"]')!)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    fireEvent(document, new Event('selectionchange'))
    expect(window.getSelection()?.isCollapsed).toBe(false)
    expect(
      document.querySelector('[data-lane="track"] [data-range-selection="transcript"]'),
    ).not.toBeNull()
    act(() => window.getSelection()?.removeAllRanges())
    fireEvent(document, new Event('selectionchange'))
    expect(document.querySelector('[data-range-selection]')).toBeNull()
    vi.unstubAllGlobals()
  })
  it('refreshes the waveform selection when selected text moves with its clip', () => {
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const range = document.createRange()
    range.selectNodeContents(document.querySelector('[data-unit-id="speech"]')!)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    fireEvent(document, new Event('selectionchange'))
    expect(useEditorStore.getState().selection).toEqual({
      origin: 'transcript',
      trackId: 'track',
      start: 0.5,
      end: 1,
    })
    act(() => useTimelineStore.getState().moveClip('clip', 8))
    expect(useEditorStore.getState().selection).toEqual({
      origin: 'transcript',
      trackId: 'track',
      start: 8.5,
      end: 9,
    })
  })
  it.each(['continuous', 'speakers'] as const)(
    'uses committed timing at the first waveform geometry mutation in %s',
    async (mode) => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe() {}
          disconnect() {}
        },
      )
      const [track] = useTimelineStore.getState().tracks
      useTimelineStore.setState({
        tracks: [{ ...track, clips: [{ ...track.clips[0], muted: false }] }],
        selectedClipId: 'clip',
      })
      useTranscriptStore.getState().setDisplayMode(mode)
      const seekTo = vi.fn()
      setAudioPlayerInstance({ seekTo } as never)
      const { container } = render(
        <>
          <TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />
          <WaveformView duration={12} providersBySource={new Map()} onAddTrack={vi.fn()} />
        </>,
      )
      const geometry = container.querySelector('.audio-panel-view')!
      const words = () => container.querySelectorAll<HTMLElement>('[data-unit-id="speech"]')
      const initial = words()[0]
      const originalLeft = geometry.querySelector<HTMLElement>('.waveform-clip')!.style.left
      const readAtCommit = async (
        changed: () => boolean,
        edit: () => void,
        inspect: () => void,
      ) => {
        let inspected = false
        let failure: unknown
        const observer = new MutationObserver(() => {
          if (!changed()) return
          observer.disconnect()
          inspected = true
          try {
            inspect()
          } catch (error) {
            failure = error
          }
        })
        observer.observe(geometry, { subtree: true, attributes: true, childList: true })
        await act(async () => edit())
        observer.disconnect()
        expect(inspected).toBe(true)
        if (failure) throw failure
      }

      try {
        window.getSelection()!.removeAllRanges()
        const oldSelection = document.createRange()
        oldSelection.selectNodeContents(initial)
        window.getSelection()!.addRange(oldSelection)
        fireEvent.contextMenu(initial)
        const oldRedact = screen.getByRole('menuitem', { name: 'Redact selection' })
        window.getSelection()!.removeAllRanges()
        fireEvent.pointerOver(initial)
        expect(initial.title).toContain('0.50')
        act(() => usePlaybackStore.getState().setCurrentTime(8.6))
        await readAtCommit(
          () => geometry.querySelector<HTMLElement>('.waveform-clip')!.style.left !== originalLeft,
          () => useTimelineStore.getState().moveClip('clip', 8),
          () => {
            expect(words()[0]).toBe(initial)
            expect(initial.title).toContain('8.50')
            expect(initial.dataset.playing).toBe('true')
            expect(oldRedact.isConnected).toBe(false)
            fireEvent.click(oldRedact)
            expect(useTimelineStore.getState().tracks[0].clips[0].redactions).toBeUndefined()
            fireEvent.click(initial)
            expect(seekTo).toHaveBeenLastCalledWith(8.5)
          },
        )
        act(() => usePlaybackStore.getState().setCurrentTime(8.8))
        await readAtCommit(
          () => geometry.querySelectorAll('.waveform-clip').length === 2,
          () => {
            useTimelineStore.getState().setSelectedClipId('clip')
            useTimelineStore.getState().splitAt(8.75)
          },
          () => {
            expect([...words()].map((word) => word.dataset.playing)).toEqual(['false', 'true'])
            const right = words()[1]
            expect(right.dataset.partial).toBe('true')
            fireEvent.pointerOver(right)
            expect(right.title).toContain('8.75')
            fireEvent.click(right)
            expect(seekTo).toHaveBeenLastCalledWith(8.75)
            const range = document.createRange()
            range.selectNodeContents(right)
            window.getSelection()!.addRange(range)
            fireEvent.keyDown(screen.getByTestId('canonical-transcript'), {
              key: 'Delete',
              code: 'Delete',
            })
            const [leftClip, rightClip] = useTimelineStore.getState().tracks[0].clips
            expect(leftClip.redactions).toEqual([])
            expect(rightClip.redactions).toMatchObject([{ sourceStart: 0.75, sourceEnd: 1 }])
          },
        )
      } finally {
        window.getSelection()!.removeAllRanges()
        setAudioPlayerInstance(null)
        vi.unstubAllGlobals()
      }
    },
  )
  it('seeks and redacts a single fallback directly, with undo and no confirmation', () => {
    const analysis = useTranscriptStore.getState().analyses[0]
    const [acoustic] = analysis.alignment.acousticEditUnits
    act(() =>
      useTranscriptStore.getState().loadAnalyses([
        {
          ...analysis,
          alignment: {
            ...analysis.alignment,
            acousticEditUnits: [{ ...acoustic, timingOrigin: 'whisper-fallback' }],
          },
        },
      ]),
    )
    const seekTo = vi.fn()
    setAudioPlayerInstance({ seekTo } as never)
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const element = screen.getByText('觉')
    fireEvent.pointerOver(element)
    expect(element.title).toContain('Approximate audio range')
    window.getSelection()!.removeAllRanges()
    fireEvent.click(element)
    expect(seekTo).toHaveBeenCalledWith(0.5)

    const range = document.createRange()
    range.selectNodeContents(element)
    window.getSelection()!.addRange(range)
    fireEvent.keyDown(screen.getByTestId('canonical-transcript'), { key: 'Delete', code: 'Delete' })
    expect(screen.queryByRole('button', { name: 'Confirm redaction' })).toBeNull()
    expect(useTimelineStore.getState().tracks[0].clips[0].redactions).toMatchObject([
      { sourceStart: 0.5, sourceEnd: 1 },
    ])
    void act(() => useTimelineStore.getState().undo())
    expect(useTimelineStore.getState().tracks[0].clips[0].redactions).toBeUndefined()
    setAudioPlayerInstance(null)
  })

  it('confirms grouped fallback text and limits a partial acoustic edit to its selected occurrence', () => {
    const track = useTimelineStore.getState().tracks[0]
    const chosen = { ...track.clips[0], sourceStart: 0.75, muted: false }
    const duplicate = { ...chosen, id: 'duplicate' }
    useTimelineStore.setState({
      tracks: [{ ...track, clips: [chosen, duplicate] }],
      selectedClipId: 'duplicate',
    })
    const analysis = useTranscriptStore.getState().analyses[0]
    useTranscriptStore.getState().loadAnalyses([
      {
        ...analysis,
        transcript: {
          ...analysis.transcript,
          units: [
            { id: 'speech' as never, text: '你', kind: 'speech' },
            { id: 'second' as never, text: '好', kind: 'speech' },
          ],
        },
        alignment: {
          validation: { version: 1, method: 'audio-evidence' },
          ...analysis.alignment,
          acousticEditUnits: [
            {
              ...analysis.alignment.acousticEditUnits[0],
              transcriptUnitIds: ['speech' as never, 'second' as never],
              granularity: 'word',
              timingOrigin: 'whisper-fallback',
            },
          ],
        },
      },
    ])
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    const element = document.querySelectorAll('[data-unit-id="speech"]')[0]
    const range = document.createRange()
    range.selectNodeContents(element)
    window.getSelection()!.addRange(range)
    fireEvent.keyDown(screen.getByTestId('canonical-transcript'), { key: 'm', code: 'KeyM' })
    expect(useTimelineStore.getState().undoStack).toHaveLength(0)
    expect(screen.getByRole('status').textContent).toContain(
      'Redacting “你” requires including “你好”',
    )
    expect(element.getAttribute('data-partial')).toBe('true')
    fireEvent.pointerOver(element)
    expect(element.getAttribute('title')).toContain('only the retained audio is editable')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm redaction' }))
    expect(
      useTimelineStore.getState().tracks[0].clips.find((clip) => clip.id === 'duplicate'),
    ).toEqual(duplicate)
    expect(
      useTimelineStore
        .getState()
        .tracks[0].clips.flatMap((clip) =>
          (clip.redactions ?? []).map((r) => [r.sourceStart, r.sourceEnd]),
        ),
    ).toEqual([[0.75, 1]])
    expect(useTimelineStore.getState().undoStack).toHaveLength(1)
  })
  it('redacts a whole sentence around unmapped internal text while speakers are still generating', () => {
    const track = useTimelineStore.getState().tracks[0]
    useTimelineStore.setState({
      tracks: [{ ...track, clips: track.clips.map((clip) => ({ ...clip, muted: false })) }],
    })
    const analysis = useTranscriptStore.getState().analyses[0]
    useTranscriptStore.getState().loadAnalyses([
      {
        ...analysis,
        diarizationStatus: 'pending',
        transcript: {
          ...analysis.transcript,
          units: [
            { id: 'speech' as never, text: '我', kind: 'speech' },
            { id: 'middle' as never, text: '嗯', kind: 'speech' },
            { id: 'end' as never, text: '好', kind: 'speech' },
          ],
        },
        alignment: {
          ...analysis.alignment,
          acousticEditUnits: [
            { ...analysis.alignment.acousticEditUnits[0], sourceStart: 0.2, sourceEnd: 0.5 },
            {
              ...analysis.alignment.acousticEditUnits[0],
              id: 'end-audio' as never,
              transcriptUnitIds: ['end' as never],
              sourceStart: 1,
              sourceEnd: 1.5,
            },
          ],
        },
      },
    ])
    render(
      <TranscriptPanel
        onGenerate={vi.fn()}
        isGenerating
        generatingStatus={{ stage: 'diarizing' }}
      />,
    )
    const range = document.createRange()
    range.setStart(document.querySelector('[data-unit-id="speech"]')!.firstChild!, 0)
    range.setEnd(document.querySelector('[data-unit-id="end"]')!.firstChild!, 1)
    window.getSelection()!.addRange(range)
    fireEvent.keyDown(screen.getByTestId('canonical-transcript'), { key: 'Delete', code: 'Delete' })
    expect(
      useTimelineStore
        .getState()
        .tracks[0].clips.flatMap((clip) =>
          (clip.redactions ?? []).map((r) => [r.sourceStart, r.sourceEnd]),
        ),
    ).toEqual([[0.2, 1.5]])
    expect(screen.queryByRole('button', { name: 'Confirm redaction' })).toBeNull()
    expect(
      useTranscriptStore
        .getState()
        .analyses[0].transcript.units.map((unit) => unit.text)
        .join(''),
    ).toBe('我嗯好')
  })
  it('does not clear a waveform-owned range on a delayed native selectionchange', () => {
    render(<TranscriptPanel onGenerate={vi.fn()} isGenerating={false} generatingStatus={null} />)
    act(() => {
      window.getSelection()?.removeAllRanges()
      useTranscriptStore.getState().setSelectedTranscriptUnitIds(new Set())
      useEditorStore
        .getState()
        .setSelection({ origin: 'timeline', trackId: 'track', start: 0.2, end: 0.4 })
    })
    fireEvent(document, new Event('selectionchange'))
    expect(useEditorStore.getState().selection).toEqual({
      origin: 'timeline',
      trackId: 'track',
      start: 0.2,
      end: 0.4,
    })
  })
})
