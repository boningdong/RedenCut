import type { Clip, TimelineBookmark, Track } from '@shared/ProjectTypes'
import { positionBookmarks } from './TimelineBookmarks'

// Order also breaks ties between different kinds of targets.
export const SNAP_TARGETS = ['clipEdges', 'bookmarks', 'playhead'] as const
export type SnapTarget = (typeof SNAP_TARGETS)[number]
export const DEFAULT_SNAP_TARGETS: readonly SnapTarget[] = ['clipEdges']

export interface ClipMoveSnap {
  threshold: number
  targets: readonly SnapTarget[]
  timelineBookmarks: TimelineBookmark[]
  playhead?: number
}

export function stationaryBookmarkTimes(
  fixed: TimelineBookmark[],
  remaining: Track[],
  moving: Clip[],
): number[] {
  // A linked stem can stay in the planner's remaining tracks even when a point
  // in its coverage will move with a Mix clip at publication.
  const movingByStem = new Map<string, Clip[]>()
  for (const track of remaining) {
    if (!track.mixLink) continue
    const movingMasterClips = moving.filter((clip) => clip.trackId === track.id)
    if (!movingMasterClips.length) continue
    for (const stemId of track.mixLink.stemTrackIds) movingByStem.set(stemId, movingMasterClips)
  }
  const movingCoverageByClip = new Map<string, Clip[]>()
  for (const track of remaining) {
    const coverage = movingByStem.get(track.id)
    if (!coverage) continue
    for (const clip of track.clips) movingCoverageByClip.set(clip.id, coverage)
  }
  return positionBookmarks(fixed, remaining)
    .filter(
      (bookmark) =>
        bookmark.kind === 'timeline' ||
        !movingCoverageByClip
          .get(bookmark.clipId)
          ?.some(
            (clip) =>
              bookmark.time >= clip.outputStart &&
              bookmark.time < clip.outputStart + (clip.sourceEnd - clip.sourceStart),
          ),
    )
    .map((bookmark) => bookmark.time)
}
