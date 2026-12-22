import { frame, pauses } from '@shared/ClipTime'
import type { Clip, Delay, Track } from '@shared/ProjectTypes'

/** Divide an event once, before splitting the selected occurrence or deriving linked children. */
export function partitionDelay(tracks: Track[], target: Clip, time: number): Track[] {
  const cut = frame(time)
  const gap = pauses(target).find((p) => p.start < cut && cut < p.end)
  if (!gap) return tracks
  const left = cut - gap.start
  const rightId = crypto.randomUUID()
  return mapDelayOwners(tracks, (delay, clip) => {
    if (delay.id !== gap.id || !(gap.trackIds ?? [target.trackId]).includes(clip.trackId)) return
    return [
      { ...delay, frames: left },
      { ...delay, id: rightId, frames: delay.frames - left },
    ]
  })
}

export function splitClipDelays(clip: Clip, time: number, source: number, left: boolean) {
  const cut = frame(time)
  const before = new Set(
    pauses(clip)
      .filter((p) => p.end <= cut)
      .map((p) => p.id),
  )
  return clip.delays?.filter((d) => (d.sourceFrame < frame(source) || before.has(d.id)) === left)
}

/** Keep hidden Mix segments and visible occurrences consistent without copying untouched clips. */
function mapDelayOwners(
  tracks: Track[],
  change: (delay: Delay, clip: Clip) => Delay[] | undefined,
) {
  function update(clip: Clip) {
    if (!clip.delays?.length) return clip
    let changed = false
    const delays = clip.delays.flatMap((d) => {
      const next = change(d, clip)
      if (!next) return [d]
      changed = true
      return next
    })
    return changed ? { ...clip, delays } : clip
  }
  return tracks.map((track) => {
    const clips = track.clips.map(update)
    const hiddenSegments = track.mixLink?.hiddenSegments?.map((segment) => ({
      ...segment,
      clip: update(segment.clip),
    }))
    return {
      ...track,
      clips,
      ...(hiddenSegments && track.mixLink ? { mixLink: { ...track.mixLink, hiddenSegments } } : {}),
    }
  })
}

export function forgetDelayTrack(tracks: Track[], removed: string) {
  return mapDelayOwners(tracks, (d) =>
    d.trackIds?.includes(removed)
      ? [{ ...d, trackIds: d.trackIds.filter((id) => id !== removed) }]
      : undefined,
  )
}
