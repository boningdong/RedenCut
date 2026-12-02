import { describe, expect, it } from 'vitest'
import type { Clip, ClipRedaction } from '@shared/ProjectTypes'
import { buildRedactionOverview, clipsOverlap, redactionDetail } from './RedactionOverviewGeometry'

function clip(
  id: string,
  outputStart: number,
  sourceEnd: number,
  redactions: ClipRedaction[] = [],
): Clip {
  return {
    id,
    trackId: 'track',
    audioSourceId: 'source' as Clip['audioSourceId'],
    sourceStart: 0,
    sourceEnd,
    outputStart,
    redactions,
    gain: 1,
    muted: false,
    effects: [],
  }
}

function edit(id: string, sourceStart: number, sourceEnd: number) {
  return { id, sourceStart, sourceEnd }
}

function overview(clips: Clip[], scrollLeft = 0, width = 25) {
  return buildRedactionOverview({
    clips,
    details: new Map(),
    overlappingClips: clipsOverlap(clips),
    scale: 1,
    scrollLeft,
    width,
  })
}

describe('redaction overview geometry', () => {
  it('keeps columns half-open, does not fill gaps, and counts multi-column edits once', () => {
    const { byColumn } = overview([
      clip('clip', 0, 25, [edit('a', 2, 4), edit('b', 4, 5), edit('c', 6.8, 7)]),
    ])
    expect(byColumn[2]).toEqual({ left: 2, right: 5, count: 2 })
    expect(byColumn[4]).toBe(byColumn[2])
    expect(byColumn[5]).toBeUndefined()
    expect(byColumn[6]).toEqual({ left: 6, right: 7, count: 1 })
    expect(byColumn[7]).toBeUndefined()
  })

  it('counts a split rear edit in both visible runs and excludes fully hidden edits', () => {
    const { byColumn } = overview([
      clip('rear', 0, 25, [
        edit('spanning', 4, 16),
        edit('hidden', 8, 10),
        edit('left-only', 5, 6),
      ]),
      clip('front', 7, 5),
    ])
    expect(byColumn[5]).toEqual({ left: 4, right: 7, count: 2 })
    expect(byColumn.slice(7, 12).every((run) => run === undefined)).toBe(true)
    expect(byColumn[13]).toEqual({ left: 12, right: 16, count: 1 })
  })

  it('counts two exposed fragments in the same run once and respects fractional offsets', () => {
    const { byColumn, clips } = overview(
      [clip('rear', 0, 25, [edit('spanning', 4, 16)]), clip('front', 7, 0.5)],
      0.25,
      10.5,
    )
    expect(byColumn[10]).toEqual({ left: 3, right: 10.5, count: 1 })
    expect(clips[0].exposed).toEqual([
      { left: 0.75, right: 6.75 },
      { left: 7.25, right: 10.5 },
    ])
  })

  it('preserves subpixel edits at both trimmed clip edges without painting the frame or gap', () => {
    const trimmed = {
      ...clip('trimmed', 2, 25, [
        edit('before', 4.8, 5),
        edit('start', 5, 5.1),
        edit('interior', 17, 17.1),
        edit('end', 24.9, 25),
        edit('after', 25, 25.1),
      ]),
      sourceStart: 5,
    }
    const { byColumn } = overview([trimmed])
    expect(byColumn[2]).toBeUndefined()
    expect(byColumn[3]).toEqual({ left: 3, right: 4, count: 1 })
    expect(byColumn[14]).toEqual({ left: 14, right: 15, count: 1 })
    expect(byColumn[20]).toEqual({ left: 20, right: 21, count: 1 })
    expect(byColumn[21]).toBeUndefined()
    expect(byColumn[22]).toBeUndefined()
  })

  it('does not move an offscreen or covered boundary edit into view', () => {
    const rear = clip('rear', 0, 20, [edit('start', 0, 0.1), edit('end', 19.9, 20)])
    const { byColumn } = overview([rear, clip('front', 19.5, 4)], 0.25)
    expect(byColumn.every((run) => run === undefined)).toBe(true)
  })

  it('uses a drawable column when a fractional edge would clip almost all of it', () => {
    const { byColumn } = overview([
      clip('fractional', 2.000000000000004, 20, [edit('end', 19.9, 20)]),
    ])
    expect(byColumn[20]).toEqual({ left: 20, right: 21, count: 1 })
    expect(byColumn[21]).toBeUndefined()
  })

  it('classifies using clip-clamped width, preserving exact-width and pinned controls', () => {
    const trimmed = {
      ...clip('clip', 0, 50, [
        edit('hidden', 1, 9),
        edit('short-trimmed', 4, 12),
        edit('boundary', 16, 32),
        edit('short-pinned', 40, 41),
      ]),
      sourceStart: 10,
    }
    expect([...redactionDetail(trimmed, 1, (id) => id === 'short-pinned').ids]).toEqual([
      'boundary',
      'short-pinned',
    ])
  })
})
