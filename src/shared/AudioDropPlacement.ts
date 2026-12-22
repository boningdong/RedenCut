import { clipFinish } from './ClipTime'
import type { Track } from './ProjectTypes'

export type AudioDropPlacement =
  { kind: 'new-track' } | { kind: 'existing-track'; trackId: string; outputStart: number }

interface StartRange {
  start: number
  end: number
}

export function audioDropTrack(tracks: readonly Track[], trackId: string): Track | undefined {
  const track = tracks.find((candidate) => candidate.id === trackId)
  if (
    !track ||
    track.mixLink ||
    tracks.some((candidate) => candidate.mixLink?.stemTrackIds.includes(trackId))
  )
    return undefined
  return track
}

/** Inclusive start bounds: touching either neighboring clip is allowed. */
export function audioDropStartRanges(track: Track, duration: number): StartRange[] {
  if (!Number.isFinite(duration) || duration <= 0) return []
  const clips = [...track.clips].sort((left, right) => left.outputStart - right.outputStart)
  const ranges: StartRange[] = []
  let previousEnd = 0
  for (const clip of clips) {
    const lastStart = clip.outputStart - duration
    if (lastStart >= previousEnd) ranges.push({ start: previousEnd, end: lastStart })
    previousEnd = Math.max(previousEnd, clipFinish(clip))
  }
  ranges.push({ start: previousEnd, end: Infinity })
  return ranges
}

export function canPlaceAudioDrop(
  tracks: readonly Track[],
  placement: AudioDropPlacement,
  duration: number,
): boolean {
  if (!Number.isFinite(duration) || duration <= 0) return false
  if (placement.kind === 'new-track') return true
  const { trackId, outputStart } = placement
  if (!Number.isFinite(outputStart + duration)) return false
  const track = audioDropTrack(tracks, trackId)
  return (
    !!track &&
    audioDropStartRanges(track, duration).some(
      ({ start, end }) => outputStart >= start && outputStart <= end,
    )
  )
}
