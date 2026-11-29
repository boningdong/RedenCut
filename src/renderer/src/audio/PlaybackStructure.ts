import { getNormalizeEffect } from '@shared/TrackEffects'
import type { Clip, Track } from '@shared/ProjectTypes'
import { timelineValuesEqual } from '../domain/TimelineSnapshot'

function samePlaybackClips(previous: Clip[], next: Clip[]): boolean {
  return (
    previous === next ||
    (previous.length === next.length &&
      previous.every((clip, index) => {
        const candidate = next[index]
        if (clip === candidate) return true
        if (!clip.bookmarks && !candidate.bookmarks) return false
        return timelineValuesEqual(
          { ...clip, bookmarks: undefined },
          { ...candidate, bookmarks: undefined },
        )
      }))
  )
}

/** Immutable clip arrays make volume updates independent of clip/redaction count. */
export function hasSamePlaybackStructure(previous: Track[], next: Track[]): boolean {
  return (
    previous === next ||
    (previous.length === next.length &&
      previous.every((track, index) => {
        const candidate = next[index]
        return (
          track.id === candidate.id &&
          track.muted === candidate.muted &&
          track.solo === candidate.solo &&
          track.mixLink === candidate.mixLink &&
          samePlaybackClips(track.clips, candidate.clips) &&
          JSON.stringify(getNormalizeEffect(track)?.params) ===
            JSON.stringify(getNormalizeEffect(candidate)?.params)
        )
      }))
  )
}
