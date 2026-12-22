import { buildAudioRenderPlan } from '@shared/audio/AudioRenderPlanBuilder'
import { frame, rate, pauses, timelineFrame } from '@shared/ClipTime'
import { mergeSourceIntervals } from '@shared/ClipRedactions'
import type { AudioSourceId, Track } from '@shared/ProjectTypes'
import type { AudioSampleProvider } from '@shared/PlayerTypes'
import { getIndependentTracks } from '@shared/SourceRouting'
import type { FrameRange } from '../domain/PauseEdits'

export const windowFrames = rate / 100
const silenceFloor = 0.001

function exclusions(tracks: Track[]) {
  const ranges: FrameRange[] = []
  for (const track of getIndependentTracks(tracks))
    for (const clip of track.clips) {
      ranges.push(...pauses(clip).map(({ start, end }) => ({ start, end })))
      for (const edit of clip.redactions ?? []) {
        const start = timelineFrame(clip, frame(Math.max(clip.sourceStart, edit.sourceStart)))
        const end = timelineFrame(clip, frame(Math.min(clip.sourceEnd, edit.sourceEnd)), true)
        if (end > start) ranges.push({ start, end })
      }
    }
  return mergeSourceIntervals(ranges)
}

/** Preserve raw signal before gain, mute, crossfades, or destructive interference. */
export async function detectPauses(
  tracks: Track[],
  providers: ReadonlyMap<AudioSourceId, AudioSampleProvider>,
  signal: AbortSignal,
) {
  const plan = buildAudioRenderPlan(
    tracks.map((track) => ({
      ...track,
      muted: false,
      solo: false,
      clips: track.clips.map((clip) => ({ ...clip, muted: false, redactions: undefined })),
    })),
    'timeline',
  )
  const peaks = new Float32Array(Math.ceil(plan.durationFrames / windowFrames))
  const coverage: FrameRange[] = []
  for (const track of plan.tracks)
    for (const { source, outputStartFrame } of track.contributions) {
      const provider = providers.get(source.audioSourceId)
      if (!provider) throw new Error('Missing scan audio')
      coverage.push({ start: outputStartFrame, end: outputStartFrame + source.frameCount })
      for (let offset = 0; offset < source.frameCount;) {
        const count = Math.min(rate * 4, source.frameCount - offset)
        const block = await provider.readFrames(source.sourceStartFrame + offset, count, signal)
        if (block.frameCount !== count || !block.channels.length)
          throw new Error('Incomplete scan audio')
        for (const channel of block.channels) {
          for (let i = 0; i < count;) {
            const position = outputStartFrame + offset + i
            const bin = Math.floor(position / windowFrames)
            const until = Math.min(count, i + windowFrames - (position % windowFrames))
            let peak = peaks[bin]
            for (; i < until; i++) peak = Math.max(peak, Math.abs(channel[i]))
            if (!Number.isFinite(peak)) throw new Error('Invalid scan audio')
            peaks[bin] = peak
          }
        }
        offset += count
      }
    }
  const blocked = exclusions(tracks)
  const runs: FrameRange[] = []
  let first = -1,
    excluded = 0,
    span = 0
  const recorded = mergeSourceIntervals(coverage)
  for (let i = 0; i < peaks.length; i++) {
    if (peaks[i] <= silenceFloor) {
      if (first < 0) first = i
      continue
    }
    if (first > 0 && i - first >= 40) {
      const start = first * windowFrames,
        end = i * windowFrames
      while (blocked[excluded]?.end <= start) excluded++
      while (recorded[span]?.end <= start) span++
      if (
        !(blocked[excluded]?.start < end) &&
        recorded[span]?.start <= start &&
        recorded[span].end >= end
      )
        runs.push({ start, end })
    }
    first = -1
  }
  return { runs, peaks }
}

export function pauseCuts(
  runs: FrameRange[],
  minimum: number,
  keep: number,
  scope?: FrameRange | null,
) {
  if (keep <= 0 || keep >= minimum) return []
  const padding = frame(keep / 2)
  return runs
    .filter(
      ({ start, end }) =>
        end - start > frame(minimum) &&
        (!scope || (start >= frame(scope.start) && end <= frame(scope.end))),
    )
    .map(({ start, end }) => ({ start: start + padding, end: end - padding }))
}
