import { clipFinish, atSource, sourceAt, frame, rate, timelineFrame } from '@shared/ClipTime'
import { linkedMasterForTrack } from './MixLinkEdits'
import type { Clip, Track } from '@shared/ProjectTypes'
import { bookmarksInSourceRange } from './TimelineBookmarks'

const clipEnd = (clip: Clip) => clipFinish(clip)
const MINIMUM_CLIP_DURATION = 1 / 48_000

export function trimClip(
  tracks: Track[],
  clipId: string,
  edge: 'start' | 'end',
  outputTime: number,
  sourceDuration: number,
): Track[] | null {
  if (
    !Number.isFinite(outputTime) ||
    !Number.isFinite(sourceDuration) ||
    sourceDuration < MINIMUM_CLIP_DURATION
  )
    return null
  const trackIndex = tracks.findIndex((track) => track.clips.some((clip) => clip.id === clipId))
  if (trackIndex < 0) return null
  const track = tracks[trackIndex]
  if (linkedMasterForTrack(tracks, track.id)) return null
  const clipIndex = track.clips.findIndex((clip) => clip.id === clipId)
  const clip = track.clips[clipIndex]
  const otherClips = track.clips.filter((item) => item.id !== clipId)
  // Extend the mapping over hidden source so a reveal restores the same speech positions.
  const full = clip.delays?.length
    ? { ...clip, sourceStart: 0, sourceEnd: sourceDuration, outputStart: 0 }
    : undefined
  if (full)
    full.outputStart =
      (frame(clip.outputStart) - timelineFrame(full, frame(clip.sourceStart), true)) / rate
  const mapping = full ?? clip

  let replacement: Clip
  if (edge === 'start') {
    const sourceLimit = full?.outputStart ?? clip.outputStart - clip.sourceStart
    const precedingEnd = Math.max(
      0,
      ...otherClips.filter((item) => clipEnd(item) <= clip.outputStart).map(clipEnd),
    )
    const latestOutputStart = clipEnd(clip) - MINIMUM_CLIP_DURATION
    const earliestOutputStart = Math.max(sourceLimit, precedingEnd)
    if (earliestOutputStart > latestOutputStart) return null
    const nextOutputStart = Math.min(latestOutputStart, Math.max(earliestOutputStart, outputTime))
    const nextSourceStart = sourceAt(mapping, nextOutputStart)
    const aligned = full ? atSource(mapping, nextSourceStart, true) : nextOutputStart
    if (aligned < earliestOutputStart || nextSourceStart >= clip.sourceEnd) return null
    replacement = { ...clip, sourceStart: nextSourceStart, outputStart: aligned }
  } else {
    const followingStart = Math.min(
      atSource(mapping, sourceDuration),
      ...otherClips
        .filter((item) => item.outputStart >= clipEnd(clip))
        .map((item) => item.outputStart),
    )
    const earliestOutputEnd = clip.outputStart + MINIMUM_CLIP_DURATION
    if (followingStart < earliestOutputEnd) return null
    const nextOutputEnd = Math.max(earliestOutputEnd, Math.min(followingStart, outputTime))
    replacement = {
      ...clip,
      sourceEnd: sourceAt(mapping, nextOutputEnd),
    }
    if (replacement.sourceEnd <= clip.sourceStart || clipEnd(replacement) > followingStart + 1e-8)
      return null
  }
  if (
    replacement.sourceStart === clip.sourceStart &&
    replacement.sourceEnd === clip.sourceEnd &&
    replacement.outputStart === clip.outputStart
  )
    return tracks
  replacement.bookmarks = bookmarksInSourceRange(
    clip.bookmarks,
    replacement.sourceStart,
    replacement.sourceEnd,
  )
  const nextTracks = [...tracks]
  nextTracks[trackIndex] = {
    ...track,
    clips: track.clips.map((item) => (item.id === clipId ? replacement : item)),
  }
  return nextTracks
}
