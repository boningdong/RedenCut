import { getNormalizeEffect } from '../TrackEffects'
import { timelineFrame } from '../ClipTime'
import { getIndependentTracks, resolveSourceSpans } from '../SourceRouting'
import type { Track } from '../ProjectTypes'
import {
  AUDIO_RENDER_SAMPLE_RATE,
  type AudioRenderPlan,
  type AudioContribution,
} from './AudioRenderPlan'
import type { GainEnvelope } from './GainEnvelope'
import type { ClipFade } from '../ClipFades'
import {
  quantizedClips,
  frameSkipRanges,
  resolveFrameTransitions,
  toFrame,
} from './RedactionTransitionResolver'
import { createTimelineTimeMap, timelineToOutputFrame } from './TimelineTimeMap'
export function buildAudioRenderPlan(
  tracks: Track[],
  mode: 'timeline' | 'edited' = 'edited',
): AudioRenderPlan {
  const independentTracks = getIndependentTracks(tracks)
  const clips = quantizedClips(independentTracks),
    skips = frameSkipRanges(clips),
    resolutions = resolveFrameTransitions(clips, skips)
  const activeTransitions = resolutions.flatMap((r) =>
    r.status === 'active' ? [r.transition] : [],
  )
  const transitions = mode === 'edited' ? activeTransitions : []
  const duration = independentTracks
    .flatMap((t) => t.clips)
    .reduce((end, c) => Math.max(end, timelineFrame(c, toFrame(c.sourceEnd))), 0)
  const editedTimeMap = createTimelineTimeMap(duration, skips, activeTransitions)
  const timeMap = mode === 'edited' ? editedTimeMap : createTimelineTimeMap(duration, [], [])
  const result = independentTracks.map((track) => {
    const contributions: AudioContribution[] = []
    for (const c of clips.filter((c) => c.track === track && !c.clip.muted)) {
      const clipFrameCount = toFrame(c.clip.sourceEnd) - toFrame(c.clip.sourceStart)
      const frameFade = (fade?: ClipFade) =>
        fade?.enabled && clipFrameCount > 0
          ? {
              frameCount: Math.min(clipFrameCount, toFrame(fade.durationSeconds)),
              curve: fade.curve,
            }
          : undefined
      const fadeIn = frameFade(c.clip.fades?.in)
      const fadeOut = frameFade(c.clip.fades?.out)
      // On each contribution, output time advances at the same rate as the owning clip.
      // Derive the local origin before Mix routing substitutes source coordinates.
      const withClipFades = (
        envelope: GainEnvelope,
        clipSourceStart: number,
        outputStart: number,
      ): GainEnvelope =>
        fadeIn || fadeOut
          ? {
              ...envelope,
              clipFades: {
                clipStartOutputFrame: outputStart - (clipSourceStart - toFrame(c.clip.sourceStart)),
                clipFrameCount,
                in: fadeIn,
                out: fadeOut,
              },
            }
          : envelope
      const wings = transitions
        .filter(
          (t) =>
            t.owner.clipId === c.clip.id &&
            t.left.sourceStartFrame >= c.start &&
            t.right.sourceStartFrame < c.end,
        )
        .flatMap((t) => [
          {
            start: t.left.sourceStartFrame,
            end: t.left.sourceStartFrame + t.frameCount,
            t,
            direction: 'out' as const,
          },
          {
            start: t.right.sourceStartFrame,
            end: t.right.sourceStartFrame + t.frameCount,
            t,
            direction: 'in' as const,
          },
        ])
        .sort((a, b) => a.start - b.start)
      const add = (start: number, end: number): void => {
        if (end <= start) return
        const outputStartFrame = timelineToOutputFrame(timeMap, start + c.offset)
        contributions.push({
          clipId: c.clip.id,
          source: {
            audioSourceId: c.clip.audioSourceId,
            sourceStartFrame: start,
            frameCount: end - start,
          },
          outputStartFrame,
          gain: c.clip.gain,
          envelope: withClipFades({ kind: 'constant' }, start, outputStartFrame),
        })
      }
      for (const r of c.retained) {
        let cursor = r.start
        for (const wing of wings) {
          if (wing.end <= r.start || wing.start >= r.end) continue
          add(cursor, wing.start)
          contributions.push({
            clipId: c.clip.id,
            source: {
              audioSourceId: c.clip.audioSourceId,
              sourceStartFrame: wing.start,
              frameCount: wing.end - wing.start,
            },
            outputStartFrame: wing.t.outputStartFrame,
            gain: c.clip.gain,
            envelope: withClipFades(
              {
                kind: 'fade',
                direction: wing.direction,
                curve: wing.t.curve,
                startOutputFrame: wing.t.outputStartFrame,
                frameCount: wing.t.frameCount,
              },
              wing.start,
              wing.t.outputStartFrame,
            ),
          })
          cursor = wing.end
        }
        add(cursor, r.end)
      }
    }
    const routedContributions = contributions.flatMap((contribution) => {
      const clip = track.clips.find((candidate) => candidate.id === contribution.clipId)!
      if (!clip.sourceOverrides?.length) return [contribution]
      return resolveSourceSpans(
        tracks,
        clip,
        contribution.source.sourceStartFrame / 48000,
        (contribution.source.sourceStartFrame + contribution.source.frameCount) / 48000,
      ).map((span) => ({
        ...contribution,
        source: {
          audioSourceId: span.audioSourceId,
          sourceStartFrame: toFrame(span.sourceStart),
          frameCount: toFrame(span.sourceEnd) - toFrame(span.sourceStart),
        },
        outputStartFrame:
          contribution.outputStartFrame +
          toFrame(span.masterSourceStart) -
          contribution.source.sourceStartFrame,
      }))
    })
    routedContributions.sort(
      (a, b) =>
        a.outputStartFrame - b.outputStartFrame ||
        a.source.sourceStartFrame - b.source.sourceStartFrame,
    )
    return {
      trackId: track.id,
      volume: track.volume,
      contributions: routedContributions,
      ...(track.gainDb !== undefined ? { gainDb: track.gainDb } : {}),
      ...(getNormalizeEffect(track) ? { normalize: getNormalizeEffect(track)!.params } : {}),
    }
  })
  return {
    sampleRate: AUDIO_RENDER_SAMPLE_RATE,
    durationFrames: timeMap.durationFrames,
    tracks: result,
    timeMap,
    resolutions,
  }
}
