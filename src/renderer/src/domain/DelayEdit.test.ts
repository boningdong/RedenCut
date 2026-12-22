import { describe, it, expect } from 'vitest'
import { atSource, sourceAt, clipFinish, pauses, rate } from '@shared/ClipTime'
import type { Track, Clip } from '@shared/ProjectTypes'
import { buildAudioRenderPlan } from '@shared/audio/AudioRenderPlanBuilder'
import { renderTrackBlock } from '@shared/audio/TrackBlockRenderer'
import { beginDelay, planDelay } from './DelayEdit'
import { trimClip } from './TimelineEdits'
import { useTimelineStore } from '../stores/TimelineStore'

function track(id: string): Track {
  const clip: Clip = {
    id,
    trackId: id,
    audioSourceId: 'source' as Clip['audioSourceId'],
    sourceStart: 0,
    sourceEnd: 5,
    outputStart: 0,
    gain: 1,
    muted: false,
    effects: [],
  }
  return {
    id,
    name: id,
    clips: [clip, { ...clip, id: id + '2', outputStart: 6 }],
    volume: 1,
    muted: false,
    solo: false,
    color: '#fff',
    effects: [],
  }
}
describe('clip delays', () => {
  it('restores hidden delays when revealing either trimmed edge', () => {
    const base = [track('a')]
    const tracks = planDelay(beginDelay(base, 'a', null, rate * 3, rate / 2, 'a')!).tracks!
    for (const side of ['start', 'end'] as const) {
      const trimmed = trimClip(tracks, 'a', side, side === 'start' ? 4 : 2, 5)!
      expect(pauses(trimmed[0].clips[0])).toHaveLength(0)
      const revealed = trimClip(trimmed, 'a', side, side === 'start' ? 0 : 5.5, 5)!
      expect(pauses(revealed[0].clips[0])).toEqual(pauses(tracks[0].clips[0]))
      expect(clipFinish(revealed[0].clips[0])).toBe(5.5)
    }
  })
  it('routes the same Mix replacement samples on both sides of a pause', () => {
    const tracks = [track('master'), track('stem')]
    tracks[0].mixLink = { stemTrackIds: ['stem'] }
    tracks[0].clips[0].sourceOverrides = [
      { id: 'r', sourceStart: 1, sourceEnd: 4, stemTrackIds: ['stem'] },
    ]
    tracks[1].clips[0].audioSourceId = 'backup' as Clip['audioSourceId']
    const changed = planDelay(
      beginDelay(tracks, 'master', null, rate * 3, rate / 2, 'gap')!,
    ).tracks!
    const plan = buildAudioRenderPlan(changed)
    expect(
      plan.tracks[0].contributions
        .filter((c) => c.source.audioSourceId === 'backup')
        .map((c) => [c.source.sourceStartFrame, c.outputStartFrame, c.source.frameCount]),
    ).toEqual([
      [rate, rate, 2 * rate],
      [3 * rate, 3.5 * rate, rate],
    ])
  })
  it('keeps linked Mix children aligned, skips unrelated groups and rejects locked shifts', () => {
    const base = [track('a'), track('b'), track('c')]
    base[0].mixLink = { stemTrackIds: ['b'] }
    base[0].clips[0].group = base[2].clips[0].group = { id: 'g' }
    base[2].clips[1].locked = true
    const edit = beginDelay(base, 'b', null, 3 * rate, rate / 2, 'd')!
    expect(planDelay({ ...edit, all: true })).toEqual({ blocker: base[2].clips[1] })
    const result = planDelay(edit).tracks!
    expect(result.map((t) => t.clips[1].outputStart)).toEqual([6.5, 6.5, 6])
    expect(result[2]).toBe(base[2])
    expect(buildAudioRenderPlan(result).tracks.map((t) => t.trackId)).toEqual(['a', 'c'])
    base[0].clips[0].locked = true
    expect(planDelay(edit).blocker?.id).toBe('a')
  })
  it('holds the right edge through a left resize and reverses synchronized gap shifts after reload', () => {
    const base = [track('a'), track('b')]
    base[1].clips.shift()
    const edit = { ...beginDelay(base, 'a', null, 3 * rate, rate / 2, 'd')!, all: true }
    const inserted = JSON.parse(JSON.stringify(planDelay(edit).tracks))
    const previous = pauses(inserted[0].clips[0])[0]
    const next = { ...edit, base: inserted, previous, start: 2.75 * rate, frames: 0.75 * rate }
    const resized = planDelay(next).tracks!
    const clip = resized[0].clips[0]
    const gap = pauses(clip)[0]
    expect(gap.end).toBe(3.5 * rate)
    expect(atSource(clip, 2.75)).toBe(3.5)
    expect(sourceAt(clip, 3.4)).toBe(2.75)
    expect(clipFinish(clip)).toBe(5.75)
    expect(resized[1].clips[0].outputStart).toBe(6.75)
    expect(planDelay({ ...next, previous: gap, base: resized }, true).tracks).toEqual(base)
  })
  it('uses one undo step, rejects stale drafts, and partitions a delay on explicit split', async () => {
    const base = [track('a')]
    const state = useTimelineStore.getState
    state().reset()
    useTimelineStore.setState({ tracks: base })
    const edited = planDelay(beginDelay(base, 'a', null, 3 * rate, rate / 2, 'd')!).tracks!
    expect(state().commitStructuralEdit(base, edited, 'Insert delay', ['a'], true)).toBe(true)
    expect(state().commitStructuralEdit(base, edited, 'stale')).toBe(false)
    expect(state().undoStack).toHaveLength(1)
    await state().undo()
    expect(state().tracks).toEqual(base)
    await state().redo()
    state().setSelectedClipId('a')
    state().splitAt(3.25)
    expect(state().tracks[0].clips.map((c) => clipFinish(c))).toEqual([3.25, 5.5, 11.5])
    state().reset()
  })
  it('renders exact leading, coincident, internal and trailing silence through a redaction', async () => {
    const t = track('a')
    t.clips.pop()
    const c = t.clips[0]
    c.sourceEnd = 8 / rate
    c.delays = [0, 3, 3, 8].map((sourceFrame, i) => ({ id: String(i), sourceFrame, frames: 2 }))
    c.redactions = [{ id: 'r', sourceStart: 2 / rate, sourceEnd: 5 / rate }]
    const provider = {
      audioSourceId: c.audioSourceId,
      sampleRate: rate,
      channels: 1,
      format: 'f32-planar' as const,
      frameCount: 8,
      async readFrames(startFrame: number, frameCount: number) {
        return {
          startFrame,
          frameCount,
          channels: [Float32Array.from({ length: frameCount }, (_, i) => i + startFrame + 1)],
        }
      },
    }
    for (const mode of ['timeline', 'edited'] as const) {
      const plan = buildAudioRenderPlan([t], mode)
      const samples = await renderTrackBlock(
        plan.tracks[0],
        0,
        plan.durationFrames,
        new Map([[c.audioSourceId, provider]]),
        new AbortController().signal,
      )
      expect([...samples[0]]).toEqual([
        0,
        0,
        1,
        2,
        ...Array(mode === 'edited' ? 4 : 7).fill(0),
        6,
        7,
        8,
        0,
        0,
      ])
    }
  })
})
