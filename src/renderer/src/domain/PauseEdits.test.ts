import { describe, expect, it, beforeEach } from 'vitest'
import { rate, frame } from '@shared/ClipTime'
import {
  ProjectFileSchema,
  TrackSchema,
  type Track,
  type AudioSourceId,
} from '@shared/ProjectTypes'
import { redactionCoverage } from '@shared/ClipRedactions'
import { buildAudioRenderPlan } from '@shared/audio/AudioRenderPlanBuilder'
import { detectPauses, pauseCuts } from '../audio/PauseDetection'
import { useTimelineStore } from '../stores/TimelineStore'
import { applyPauses, pendingPauses, reviewPauses } from './PauseEdits'
import { duplicateClips } from '../actions/ClipClipboardActions'

const ids = [
  '550e8400-e29b-41d4-a716-446655440000',
  '550e8400-e29b-41d4-a716-446655440001',
] as AudioSourceId[]
const tracks = () =>
  ids.map((audioSourceId, index) =>
    TrackSchema.parse({
      id: `t${index}`,
      name: `Track ${index}`,
      clips: [
        {
          id: `c${index}`,
          trackId: `t${index}`,
          audioSourceId,
          sourceStart: 0,
          sourceEnd: 12,
          outputStart: 0,
        },
      ],
    }),
  )
function audio() {
  return new Map(
    ids.map((audioSourceId, i) => [
      audioSourceId,
      {
        audioSourceId,
        format: 'f32-planar' as const,
        sampleRate: rate,
        channels: 2,
        frameCount: 12 * rate,
        async readFrames(startFrame: number, frameCount: number) {
          const signal = Float32Array.from({ length: frameCount }, (_, index) => {
            const t = (startFrame + index) / rate
            return (t >= 1 + i * 0.5 && t < 3) ||
              (t >= 4 && t < 6) ||
              (t >= 7 && t < 8) ||
              (t >= 9 && t < 11)
              ? 0
              : i
                ? -0.002
                : 0.002
          })
          return { startFrame, frameCount, channels: [new Float32Array(frameCount), signal] }
        },
      },
    ]),
  )
}
const scan = async (input: Track[]) =>
  (await detectPauses(input, audio(), new AbortController().signal)).runs
const cuts = [
  { start: 79200, end: 136800 },
  { start: 199200, end: 280800 },
  { start: 439200, end: 520800 },
]
const timeline = () => useTimelineStore.getState()
function reopen(input: Track[]) {
  const project = {
    version: 9,
    createdAt: '2026-12-22',
    audioSettings: { processingSampleRate: rate },
    tracks: input,
    audioSources: ids.map((id) => ({
      id,
      displayName: 'audio.wav',
      location: { mode: 'copy', path: `media/${id}/audio.wav` },
      fingerprint: { byteLength: 10, modifiedTimeMs: 1, sha256: 'a'.repeat(64) },
      metadata: {
        durationSeconds: 12,
        sampleRate: rate,
        channels: 2,
        codec: 'wav',
        bitrateKbps: 0,
      },
    })),
  }
  return ProjectFileSchema.parse(JSON.parse(JSON.stringify(project))).tracks
}
describe('shared silence', () => {
  it('protects quiet second-channel speech before cancellation and ignores mute and solo', async () => {
    const input = tracks()
    input[0].solo = true
    input[1].clips[0].muted = true
    const runs = await scan(input)
    expect(pauseCuts(runs, 1, 0.3)).toEqual(cuts)
    expect(pauseCuts(runs, 1, 0.3, { start: 0, end: 3.5 })).toEqual(cuts.slice(0, 1))
    expect(pauseCuts(runs, 1, 0.3, { start: 1.6, end: 3 })).toEqual([])
    expect(pauseCuts(runs, 0.4, 0.5)).toEqual([])
  })
  it('protects routed replacement speech and ignores unused backup audio', async () => {
    const input = tracks()
    input[0].mixLink = { stemTrackIds: ['t1'] }
    expect((await scan(input))[0].start).toBe(rate)
    input[0].clips[0].sourceOverrides = [
      { id: 'override', sourceStart: 1, sourceEnd: 2, stemTrackIds: ['t1'] },
    ]
    expect((await scan(input))[0].start).toBe(rate * 1.5)
  })
  it('excludes intentional delays, manual and all automatic states on repeat scans', async () => {
    const input = tracks()
    for (const t of input) t.clips[0].delays = [{ id: 'd', sourceFrame: 5 * rate, frames: rate }]
    input[0].clips[0].redactions = [{ id: 'm', sourceStart: 10, sourceEnd: 10.5 }]
    expect(pauseCuts(await scan(input), 1, 0.3)).toEqual(cuts.slice(0, 1))
    const applied = applyPauses(input, cuts.slice(0, 1))
    for (const state of [
      applied,
      reviewPauses(applied, 'toggle'),
      reviewPauses(applied, 'approve'),
    ])
      expect(pauseCuts(await scan(state), 1, 0.3)).toEqual([])
  })
  it('maps trims and offsets and skips empty gaps', async () => {
    const [track] = tracks()
    const clip = track.clips[0]
    clip.sourceStart = 3
    clip.outputStart = 5
    clip.sourceEnd = 7
    track.clips.push({ ...clip, id: 'later', outputStart: 15 })
    const result = pauseCuts(await scan([track]), 1, 0.3)
    expect(result).toHaveLength(2)
    expect(result[0].start).toBe(frame(6.15))
    expect(applyPauses([track], result)[0].clips[1].redactions![0].sourceStart).toBeCloseTo(4.15)
  })
  it('fails closed on a missing provider', async () => {
    await expect(detectPauses(tracks(), new Map(), new AbortController().signal)).rejects.toThrow()
  })
})
describe('pause history', () => {
  beforeEach(() => {
    timeline().reset()
    timeline().loadFromProject([], tracks())
  })
  it('copies only the owning paths in the transform and committed snapshot', async () => {
    const paired = applyPauses(tracks(), cuts)
    const other = applyPauses(tracks(), cuts)[0]
    const unrelated = { ...other.clips[0], id: 'later', outputStart: 13 }
    paired[0].clips.push(unrelated)
    paired.push({
      ...other,
      id: 'third',
      clips: [{ ...other.clips[0], id: 'third-clip', trackId: 'third' }],
    })
    timeline().loadFromProject([], paired)
    const initial = timeline().tracks
    const id = initial[0].clips[0].redactions![1].automatic!.eventId
    const check = (next: Track[]) => {
      expect(next[2]).toBe(initial[2])
      expect(next[0].clips[1]).toBe(initial[0].clips[1])
      for (const i of [0, 1]) {
        const edits = next[i].clips[0].redactions!
        const before = initial[i].clips[0].redactions!
        expect(edits[0]).toBe(before[0])
        expect(edits[2]).toBe(before[2])
        expect(edits[1].automatic?.state).toBe('inactive')
        expect(before[1].automatic?.state).toBe('active')
      }
    }
    expect(reviewPauses(initial, 'toggle', 'unknown')).toBe(initial)
    expect(timeline().reviewPauses('toggle', 'unknown')).toBe(false)
    check(reviewPauses(initial, 'toggle', id))
    expect(timeline().reviewPauses('toggle', id)).toBe(true)
    check(timeline().tracks)
    expect(timeline().undoStack).toHaveLength(1)
    await timeline().undo()
    expect(timeline().tracks).toEqual(initial)
  })
  it('serializes paired source cuts and reversible activity without losing origin', async () => {
    const initial = timeline().tracks
    expect(timeline().applyPauses(initial, cuts)).toBe(true)
    expect(timeline().applyPauses(initial, cuts)).toBe(false)
    expect(timeline().undoStack).toHaveLength(1)
    await timeline().undo()
    expect(timeline().tracks).toEqual(initial)
    await timeline().redo()
    const saved = reopen(timeline().tracks)
    const edits = saved.map((t) => t.clips[0].redactions![0])
    expect(edits[0].id).not.toBe(edits[1].id)
    expect(edits[0].automatic).toEqual(edits[1].automatic)
    for (const edit of edits)
      expect([frame(edit.sourceStart), frame(edit.sourceEnd)]).toEqual([79200, 136800])
    expect(buildAudioRenderPlan(saved).durationFrames).toBe(frame(7.4))
    const id = edits[0].automatic!.eventId
    timeline().reviewPauses('toggle', id)
    const inactive = reopen(timeline().tracks)
    expect(buildAudioRenderPlan(inactive).durationFrames).toBe(frame(8.6))
    expect(redactionCoverage(inactive[0].clips[0], 2, 2.2)).toBe('none')
    timeline().loadFromProject([], inactive)
    timeline().reviewPauses('approve', id)
    const approved = reopen(timeline().tracks)
    expect(pendingPauses(approved)).toHaveLength(2)
    expect(approved[1].clips[0].redactions![0].automatic).toEqual({
      eventId: id,
      state: 'approved',
      origin: 'long-pause',
    })
    expect(redactionCoverage(approved[0].clips[0], 2, 2.2)).toBe('full')
    await timeline().undo()
    expect(pendingPauses(timeline().tracks)[0].active).toBe(false)
    await timeline().redo()
    timeline().reviewPauses('remove')
    expect(timeline().tracks[0].clips[0].redactions).toHaveLength(1)
    await timeline().undo()
    expect(pendingPauses(timeline().tracks)).toHaveLength(2)
    timeline().reviewPauses('approve')
    expect(pendingPauses(timeline().tracks)).toHaveLength(0)
  })
  it('orders separate scans, removes synchronized events and approves a real resize only', async () => {
    timeline().applyPauses(timeline().tracks, cuts.slice(1))
    timeline().applyPauses(timeline().tracks, cuts.slice(0, 1))
    const [first, second] = pendingPauses(timeline().tracks)
    expect(first.start).toBeCloseTo(1.65)
    timeline().removeRedaction(first.clipId, first.redactionId)
    expect(timeline().tracks.map((t) => t.clips[0].redactions?.length)).toEqual([2, 2])
    await timeline().undo()
    timeline().reviewPauses('toggle', second.eventId)
    const edit = timeline().tracks[0].clips[0].redactions![0]
    timeline().updateRedaction(second.clipId, second.redactionId, edit)
    expect(pendingPauses(timeline().tracks)).toHaveLength(3)
    timeline().updateRedaction(second.clipId, second.redactionId, {
      sourceStart: 4.25,
      sourceEnd: 5.85,
    })
    expect(pendingPauses(timeline().tracks)).toHaveLength(2)
    await timeline().undo()
    expect(pendingPauses(timeline().tracks)[1].active).toBe(false)
  })
  it('protects a locked member atomically', () => {
    const locked = tracks()
    locked[1].clips[0].locked = true
    timeline().loadFromProject([], locked)
    expect(timeline().applyPauses(timeline().tracks, cuts)).toBe(false)
    expect(timeline().undoStack).toHaveLength(0)
  })
  it('separates pasted events and preserves split coverage', async () => {
    timeline().applyPauses(timeline().tracks, cuts.slice(0, 1))
    timeline().setSelectedClipId('c0')
    expect(duplicateClips()).toBe(true)
    expect(pendingPauses(timeline().tracks)).toHaveLength(2)
    await timeline().undo()
    timeline().setSelectedClipId('c0')
    timeline().splitAt(2)
    expect(timeline().tracks[0].clips).toHaveLength(2)
    expect(pendingPauses(timeline().tracks)).toHaveLength(1)
  })
})
