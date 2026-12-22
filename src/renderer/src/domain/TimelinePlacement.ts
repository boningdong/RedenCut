import { clipLength } from '@shared/ClipTime'
import { linkedMasterForTrack } from './MixLinkEdits'
import type { Clip, Track } from '@shared/ProjectTypes'
import { SNAP_TARGETS, stationaryBookmarkTimes, type ClipMoveSnap } from './TimelineSnapTargets'

export interface ClipPlacement {
  tracks: Track[]
  clipIds: string[]
  guideTime?: number
}

interface LocatedClip {
  clip: Clip
  trackIndex: number
}

interface Interval {
  start: number
  end: number
}

const duration = (clip: Clip) => clipLength(clip)
const end = (clip: Clip) => clip.outputStart + duration(clip)

function nearestCandidate(
  requested: number,
  minimum: number,
  forbidden: Interval[],
  legal: (candidate: number) => boolean,
): number {
  if (legal(requested)) return requested
  const candidates = [
    minimum,
    ...forbidden
      .flatMap((range) => [range.start, range.end])
      .filter((candidate) => candidate >= minimum),
  ].filter(legal)
  return candidates.reduce((nearest, candidate) =>
    Math.abs(candidate - requested) < Math.abs(nearest - requested) ? candidate : nearest,
  )
}

function nearestSnap(
  requested: number,
  selected: LocatedClip[],
  remaining: Track[],
  settings: ClipMoveSnap,
  legal: (candidate: number) => boolean,
) {
  let best: { outputStart: number; guideTime: number; distance: number } | undefined
  const moving = selected.map(({ clip }) => clip)
  for (const target of SNAP_TARGETS) {
    if (!settings.targets.includes(target)) continue
    const times =
      target === 'clipEdges'
        ? remaining.flatMap((track) => track.clips.flatMap((clip) => [clip.outputStart, end(clip)]))
        : target === 'bookmarks'
          ? stationaryBookmarkTimes(settings.timelineBookmarks, remaining, moving)
          : settings.playhead === undefined
            ? []
            : [settings.playhead]
    for (const clip of moving) {
      const offset = clip.outputStart - moving[0].outputStart
      const relativeEdges = [offset, offset + duration(clip)]
      for (const time of times)
        for (const relativeEdge of relativeEdges) {
          const outputStart = time - relativeEdge
          const distance = Math.abs(outputStart - requested)
          if (
            distance <= settings.threshold &&
            (!best || distance < best.distance) &&
            legal(outputStart)
          )
            best = { outputStart, guideTime: time, distance }
        }
    }
  }
  return best
}

function sortClips(clips: Clip[]): Clip[] {
  return [...clips].sort((left, right) => left.outputStart - right.outputStart)
}

export function planClipPlacement(
  tracks: Track[],
  ids: string[],
  anchorId: string,
  outputStart: number,
  targetTrackId: string,
  options: { insert: boolean; snap?: ClipMoveSnap },
): ClipPlacement | null {
  if (!Number.isFinite(outputStart) || ids.length === 0) return null
  const uniqueIds = [...new Set(ids)]
  const selectedIds = new Set(uniqueIds)
  const located = new Map<string, LocatedClip>()
  tracks.forEach((track, trackIndex) => {
    track.clips.forEach((clip) => {
      if (selectedIds.has(clip.id)) located.set(clip.id, { clip, trackIndex })
    })
  })
  if (located.size !== uniqueIds.length || !located.has(anchorId)) return null
  const anchor = located.get(anchorId)!
  const targetIndex = tracks.findIndex((track) => track.id === targetTrackId)
  if (targetIndex < 0) return null
  const selected = uniqueIds.map((id) => located.get(id)!)
  const destinationIndices = new Map<string, number>()
  for (const item of selected) {
    const destinationIndex = targetIndex + item.trackIndex - anchor.trackIndex
    if (destinationIndex < 0 || destinationIndex >= tracks.length) return null
    const sourceTrack = tracks[item.trackIndex]
    const targetTrack = tracks[destinationIndex]
    if (
      linkedMasterForTrack(tracks, sourceTrack.id) ||
      linkedMasterForTrack(tracks, targetTrack.id) ||
      ((sourceTrack.mixLink || targetTrack.mixLink) && sourceTrack.id !== targetTrack.id)
    )
      return null
    destinationIndices.set(item.clip.id, destinationIndex)
  }

  const remaining = tracks.map((track) => {
    const clips = track.clips.filter((clip) => !selectedIds.has(clip.id))
    return clips.length === track.clips.length ? track : { ...track, clips }
  })
  const anchorRelative = selected.map((item) => ({
    item,
    offset: item.clip.outputStart - anchor.clip.outputStart,
  }))
  const minimum = Math.max(...anchorRelative.map(({ offset }) => -offset), 0)
  let plannedStart = Math.max(minimum, outputStart)
  let guideTime: number | undefined

  if (options.insert) {
    const affected = new Set(destinationIndices.values())
    const minimumOffset = Math.min(...anchorRelative.map(({ offset }) => offset))
    const requestedGroupStart = outputStart + minimumOffset
    const seams = [
      0,
      ...[...affected].flatMap((index) =>
        remaining[index].clips.flatMap((clip) => [clip.outputStart, end(clip)]),
      ),
    ]
      .filter((seam) => seam - minimumOffset >= minimum)
      .sort(
        (left, right) =>
          Math.abs(left - requestedGroupStart) - Math.abs(right - requestedGroupStart),
      )
    let inserted: Track[] | undefined
    for (const seam of seams) {
      const candidateStart = seam - minimumOffset
      const groupStart = seam
      const groupEnd = Math.max(
        ...anchorRelative.map(({ item, offset }) => candidateStart + offset + duration(item.clip)),
      )
      const span = groupEnd - groupStart
      const candidateTracks = [...remaining]
      for (const destinationIndex of affected) {
        candidateTracks[destinationIndex] = {
          ...candidateTracks[destinationIndex],
          clips: candidateTracks[destinationIndex].clips.map((clip) =>
            clip.outputStart >= groupStart
              ? { ...clip, outputStart: clip.outputStart + span }
              : clip,
          ),
        }
      }
      const valid = anchorRelative.every(({ item, offset }, selectedIndex) => {
        const destinationIndex = destinationIndices.get(item.clip.id)!
        const movedStart = candidateStart + offset
        const movedEnd = movedStart + duration(item.clip)
        const overlapsExisting = candidateTracks[destinationIndex].clips.some(
          (clip) => movedStart < end(clip) && movedEnd > clip.outputStart,
        )
        const overlapsSelected = anchorRelative.some(
          ({ item: other, offset: otherOffset }, index) => {
            if (
              index >= selectedIndex ||
              destinationIndices.get(other.clip.id) !== destinationIndex
            )
              return false
            const otherStart = candidateStart + otherOffset
            return movedStart < otherStart + duration(other.clip) && movedEnd > otherStart
          },
        )
        return !overlapsExisting && !overlapsSelected
      })
      if (valid) {
        plannedStart = candidateStart
        guideTime = seam
        inserted = candidateTracks
        break
      }
    }
    if (!inserted) return null
    remaining.splice(0, remaining.length, ...inserted)
  } else {
    const forbidden: Interval[] = []
    for (const { item, offset } of anchorRelative) {
      const destinationIndex = destinationIndices.get(item.clip.id)!
      for (const other of remaining[destinationIndex].clips)
        forbidden.push({
          start: other.outputStart - (offset + duration(item.clip)),
          end: end(other) - offset,
        })
    }
    const legal = (candidate: number) =>
      candidate >= minimum &&
      !forbidden.some((range) => candidate > range.start && candidate < range.end)
    const snapped =
      options.snap &&
      nearestSnap(
        plannedStart,
        [anchor, ...selected.filter((item) => item.clip.id !== anchorId)],
        remaining,
        options.snap,
        legal,
      )
    guideTime = snapped?.guideTime
    plannedStart = snapped?.outputStart ?? nearestCandidate(plannedStart, minimum, forbidden, legal)
  }

  const nextTracks = [...remaining]
  for (const { item, offset } of anchorRelative) {
    const destinationIndex = destinationIndices.get(item.clip.id)!
    const moved = {
      ...item.clip,
      trackId: tracks[destinationIndex].id,
      outputStart: plannedStart + offset,
    }
    if (moved.trackId !== item.clip.trackId && item.clip.delays) {
      moved.delays = item.clip.delays.map((d) => ({
        ...d,
        id: d.trackIds && d.trackIds.length > 1 ? crypto.randomUUID() : d.id,
        trackIds: [moved.trackId],
      }))
    }
    nextTracks[destinationIndex] = {
      ...nextTracks[destinationIndex],
      clips: sortClips([...nextTracks[destinationIndex].clips, moved]),
    }
  }
  return {
    tracks: nextTracks,
    clipIds: uniqueIds,
    ...(guideTime === undefined ? {} : { guideTime }),
  }
}
