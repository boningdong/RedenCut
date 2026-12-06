import { describe, expect, it, vi } from 'vitest'
import type { Track } from '@shared/ProjectTypes'
import type { RendererSpeechAnalysis } from '@shared/speech.types'
import { projectTranscript, findTranscriptOverlaps } from './transcriptProjection'
import * as redactions from '@shared/ClipRedactions'

const analysis = (source = 'source'): RendererSpeechAnalysis =>
  ({
    audioSourceId: source as never,
    analysisRevisionId: `revision-${source}`,
    transcript: {
      units: [
        { id: 'a', text: 'Hello', kind: 'speech' },
        { id: 'p', text: '.', kind: 'punctuation' },
        { id: 'u', text: 'uncertain', kind: 'speech' },
      ],
    },
    alignment: {
      validation: { version: 1, method: 'audio-evidence' },
      acousticEditUnits: [
        { id: 'acoustic', transcriptUnitIds: ['a'], sourceStart: 1, sourceEnd: 3 },
      ],
    },
    speakerAttribution: { attributions: [] },
    speakers: [],
    speakerLabelOverrides: [],
  }) as unknown as RendererSpeechAnalysis
const track = (id: string, outputStart = 0, source = 'source'): Track =>
  ({
    id,
    name: id,
    color: '#fff',
    volume: 1,
    muted: false,
    solo: false,
    effects: [],
    clips: [
      {
        id: `clip-${id}`,
        trackId: id,
        audioSourceId: source as never,
        sourceStart: 0,
        sourceEnd: 4,
        outputStart,
        gain: 1,
        muted: false,
        effects: [],
      },
    ],
  }) as Track

describe('timeline transcript projection', () => {
  it('prepares each clip union once for several timed words and preserves coverage at its edges', () => {
    const source = analysis()
    source.transcript.units = ['full', 'partial', 'touch'].map((id) => ({
      id,
      text: id,
      kind: 'speech',
    })) as never
    source.alignment.acousticEditUnits = [
      { id: 'full', transcriptUnitIds: ['full'], sourceStart: 0.5, sourceEnd: 1.25 + 5e-10 },
      { id: 'partial', transcriptUnitIds: ['partial'], sourceStart: 1, sourceEnd: 1.5 },
      { id: 'touch', transcriptUnitIds: ['touch'], sourceStart: 1.25, sourceEnd: 1.5 },
    ] as never
    const a = track('a')
    const clip = {
      ...a.clips[0],
      sourceStart: 0.75,
      redactions: [
        { id: 'touching', sourceStart: 1, sourceEnd: 1.25 },
        { id: 'leading', sourceStart: 0, sourceEnd: 0.9 },
        { id: 'overlap', sourceStart: 0.8, sourceEnd: 1 },
      ],
    }
    a.clips = [clip, { ...clip, id: 'duplicate', outputStart: 10, muted: true, redactions: [] }]
    const prepare = vi.spyOn(redactions, 'clipRedactionRanges')
    try {
      const { units } = projectTranscript([source], [a])
      expect(prepare.mock.calls).toEqual([[clip], [a.clips[1]]])
      expect(units.map(({ unit, redaction, muted }) => [unit.id, redaction, muted])).toEqual([
        ['full', 'full', true],
        ['partial', 'partial', false],
        ['touch', 'none', false],
        ['full', 'none', true],
        ['partial', 'none', true],
        ['touch', 'none', true],
      ])
      expect(units[0]).toMatchObject({ sourceStart: 0.75, outputStart: 0, partial: true })
    } finally {
      prepare.mockRestore()
    }
  })

  it('projects every source occurrence with distinct identity and output times', () => {
    const a = track('a')
    a.clips.push({ ...a.clips[0], id: 'duplicate', outputStart: 10 })
    const { units: result, wordsByKey } = projectTranscript(
      [analysis(), analysis('other')],
      [a, track('b', 5, 'other')],
    )
    expect(
      result
        .filter((u) => u.unit.id === 'a')
        .map((u) => [u.track.id, u.clip.id, u.outputStart, u.outputEnd]),
    ).toEqual([
      ['a', 'clip-a', 1, 3],
      ['b', 'clip-b', 6, 8],
      ['a', 'duplicate', 11, 13],
    ])
    expect(new Set(result.map((u) => u.id)).size).toBe(result.length)
    expect(wordsByKey.size).toBe(result.length)
    expect(result.every((unit) => wordsByKey.get(unit.wordKey!) === unit)).toBe(true)
  })
  it('clips acoustic intervals to source trims and preserves untimed punctuation without inventing timing', () => {
    const a = track('a')
    a.clips[0].sourceStart = 2
    a.clips[0].sourceEnd = 2.5
    a.clips[0].outputStart = 8
    const { units: result } = projectTranscript([analysis()], [a])
    expect(result[0]).toMatchObject({
      sourceStart: 2,
      sourceEnd: 2.5,
      outputStart: 8,
      outputEnd: 8.5,
      partial: true,
    })
    expect(result.find((u) => u.unit.id === 'p')?.outputStart).toBeNull()
    expect(result.find((u) => u.unit.id === 'u')?.outputStart).toBeNull()
    expect(projectTranscript([analysis()], []).units).toEqual([])
  })
  it('finds nested intervals but excludes touching units and retains only their own untimed neighbors', () => {
    const source = analysis()
    source.transcript.units = [
      { id: 'long', text: 'Words', kind: 'speech' },
      { id: 'p', text: '.', kind: 'punctuation' },
      { id: 'edge', text: 'Edge', kind: 'speech' },
      { id: 'inside', text: 'Inside', kind: 'speech' },
      { id: 'after', text: 'After', kind: 'speech' },
    ] as never
    source.alignment.acousticEditUnits = [
      { id: 'edge', transcriptUnitIds: ['edge'], sourceStart: 3, sourceEnd: 5 },
      { id: 'inside', transcriptUnitIds: ['inside'], sourceStart: 5.5, sourceEnd: 6 },
      { id: 'long', transcriptUnitIds: ['long'], sourceStart: 1, sourceEnd: 9 },
      { id: 'after', transcriptUnitIds: ['after'], sourceStart: 7, sourceEnd: 8 },
    ] as never
    const a = track('a')
    a.clips[0] = { ...a.clips[0], sourceStart: 5, sourceEnd: 7, outputStart: 10 }
    const read = (tracks: Track[]) =>
      projectTranscript([source], tracks).units.map((o) => [o.unit.id, o.outputStart, o.outputEnd])
    expect(read([a])).toEqual([
      ['long', 10, 12],
      ['p', null, null],
      ['inside', 10.5, 11],
    ])
    const moved = { ...a, clips: [{ ...a.clips[0], outputStart: 20 }] }
    expect(read([moved])).toEqual([
      ['long', 20, 22],
      ['p', null, null],
      ['inside', 20.5, 21],
    ])
    expect(read([a])).toEqual([
      ['long', 10, 12],
      ['p', null, null],
      ['inside', 10.5, 11],
    ])
  })
  it('finds only positive audible cross-track intersections, including three tracks', () => {
    const { units } = projectTranscript(
      [analysis()],
      [track('a'), track('b', 1), track('c', 1.5), track('touch', 2)],
    )
    expect(findTranscriptOverlaps(units).map((r) => [r.start, r.end, r.trackIds])).toEqual([
      [2, 2.5, ['a', 'b']],
      [2.5, 3, ['a', 'b', 'c']],
      [3, 4, ['b', 'c', 'touch']],
      [4, 4.5, ['c', 'touch']],
    ])
    const muted = track('b', 1)
    muted.muted = true
    expect(
      findTranscriptOverlaps(projectTranscript([analysis()], [track('a'), muted]).units),
    ).toEqual([])
    expect(
      findTranscriptOverlaps(projectTranscript([analysis()], [track('a'), track('b', 2)]).units),
    ).toEqual([])
  })
  it('does not classify duplicate same-track speech as cross-track overlap', () => {
    const a = track('a')
    a.clips.push({ ...a.clips[0], id: 'duplicate' })
    expect(findTranscriptOverlaps(projectTranscript([analysis()], [a]).units)).toEqual([])
  })
  it('keeps natural Latin punctuation spacing without altering transcript text', () => {
    const { units: result } = projectTranscript([analysis()], [track('a')])
    expect(result.map((u) => `${u.leadingSpace ? ' ' : ''}${u.unit.text}`).join('')).toBe(
      'Hello. uncertain',
    )
  })
})

it('keeps legacy text readable without advertising unverified playback or overlap bounds', () => {
  const legacy = analysis()
  delete legacy.alignment.validation
  const { units } = projectTranscript([legacy], [track('a'), track('b')])
  expect(
    units
      .filter((u) => u.unit.kind === 'speech')
      .every((u) => u.outputStart === null && u.outputEnd === null),
  ).toBe(true)
  expect(units.map((u) => u.unit.text)).toContain('Hello')
  expect(findTranscriptOverlaps(units)).toEqual([])
})

it('preserves shared recovered timing metadata instead of presenting fabricated character precision', () => {
  const recovered = analysis()
  recovered.transcript.units = [
    { id: 'a', text: '乙', kind: 'speech' },
    { id: 'b', text: '丙', kind: 'speech' },
  ] as never
  recovered.alignment.acousticEditUnits = [
    {
      id: 'group',
      transcriptUnitIds: ['a', 'b'],
      sourceStart: 1,
      sourceEnd: 2,
      timingOrigin: 'anchor-inferred',
      granularity: 'phrase',
    },
  ] as never
  const { units } = projectTranscript([recovered], [track('a')])
  expect(
    units.map((u) => [u.outputStart, u.outputEnd, u.timingOrigin, u.acousticUnitSize]),
  ).toEqual([
    [1, 2, 'anchor-inferred', 2],
    [1, 2, 'anchor-inferred', 2],
  ])
})
