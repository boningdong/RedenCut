import type { Clip, Track } from '@shared/ProjectTypes'
import { resolveSourceSpans } from '@shared/SourceRouting'
import { timelineValuesEqual } from './TimelineSnapshot'

/** Transcript content and stale edit targets exclude clip protection metadata. */
export function withoutClipProtection({ group: _group, locked: _locked, ...content }: Clip) {
  return content
}

export function groupMembers(tracks: Track[], groupId: string): Clip[] {
  return tracks.flatMap((track) => track.clips.filter((clip) => clip.group?.id === groupId))
}

export function changesLockedClip(
  before: Track[],
  after: Track[],
  changingLock?: ReadonlySet<string>,
): boolean {
  return !!changedLockedClip(before, after, changingLock)
}
export function changedLockedClip(
  before: Track[],
  after: Track[],
  changingLock?: ReadonlySet<string>,
): Clip | undefined {
  if (before === after) return undefined
  const locked = before.flatMap((track) => track.clips.filter((clip) => clip.locked))
  if (!locked.length) return undefined
  const nextClips = new Map(after.flatMap((track) => track.clips.map((clip) => [clip.id, clip])))
  const linkedBefore = new Set(before.flatMap((track) => track.mixLink?.stemTrackIds ?? []))
  const linkedAfter = new Set(after.flatMap((track) => track.mixLink?.stemTrackIds ?? []))
  return locked.find((clip) => {
    const next = nextClips.get(clip.id)
    if (!next || linkedBefore.has(clip.trackId) !== linkedAfter.has(next.trackId)) return true
    return !timelineValuesEqual(
      clip,
      changingLock?.has(clip.id) ? { ...next, locked: clip.locked } : next,
    )
  })
}

export function changesLockedRouting(before: Track[], after: Track[]): boolean {
  const hasChangedStem = (id: string) =>
    before.find((track) => track.id === id)?.clips !== after.find((track) => track.id === id)?.clips
  const routedSpans = (tracks: Track[], clip: Clip) =>
    resolveSourceSpans(tracks, clip, clip.sourceStart, clip.sourceEnd).map(
      ({ trackId, audioSourceId, sourceStart, sourceEnd, masterSourceStart, masterSourceEnd }) => [
        trackId,
        audioSourceId,
        sourceStart,
        sourceEnd,
        masterSourceStart,
        masterSourceEnd,
      ],
    )
  return before.some((track) =>
    track.clips.some((clip) => {
      if (
        !clip.locked ||
        !clip.sourceOverrides?.some((range) => range.stemTrackIds.some(hasChangedStem))
      )
        return false
      try {
        return !timelineValuesEqual(routedSpans(before, clip), routedSpans(after, clip))
      } catch {
        // A protected replacement cannot lose valid source coverage.
        return true
      }
    }),
  )
}

/** Preserve the last member if clearing its group would edit a locked clip. */
export function dissolveGroupsAfterRemoval(before: Track[], after: Track[]): Track[] {
  const counts = (tracks: Track[]) => {
    const groups = new Map<string, number>()
    for (const track of tracks)
      for (const { group } of track.clips)
        if (group) groups.set(group.id, (groups.get(group.id) ?? 0) + 1)
    return groups
  }
  const previous = counts(before)
  if (!previous.size) return after
  const remaining = counts(after)
  const shouldDissolve = ({ group, locked }: Clip) =>
    !locked && group && remaining.get(group.id) === 1 && (previous.get(group.id) ?? 0) > 1
  return after.map((track) =>
    track.clips.some(shouldDissolve)
      ? {
          ...track,
          clips: track.clips.map((clip) =>
            shouldDissolve(clip) ? { ...clip, group: undefined } : clip,
          ),
        }
      : track,
  )
}
