import { atSource, clipFinish, frame, rate, sourceAt } from '@shared/ClipTime'
import { pendingEdit } from '@shared/ClipRedactions'
import { getIndependentTracks } from '@shared/SourceRouting'
import { pauseOrigin, reviewState, type Track, type ClipRedaction } from '@shared/ProjectTypes'

export interface FrameRange {
  start: number
  end: number
}
export type ReviewAction = 'toggle' | 'approve' | 'remove'
export interface PendingPause {
  trackId: string
  eventId: string
  clipId: string
  redactionId: string
  start: number
  end: number
  active: boolean
}

export function pendingPauses(tracks: Track[]) {
  const events = new Map<string, PendingPause>()
  for (const track of getIndependentTracks(tracks))
    for (const clip of track.clips) {
      for (const edit of clip.redactions ?? []) {
        const automatic = pendingEdit(edit)
        if (!automatic) continue
        const start = atSource(clip, Math.max(clip.sourceStart, edit.sourceStart))
        const end = atSource(clip, Math.min(clip.sourceEnd, edit.sourceEnd), true)
        if (end <= start) continue
        const current = events.get(automatic.eventId)
        if (current && current.start <= start) current.end = Math.max(end, current.end)
        else
          events.set(automatic.eventId, {
            trackId: track.id,
            eventId: automatic.eventId,
            clipId: clip.id,
            redactionId: edit.id,
            start,
            end: Math.max(end, current?.end ?? end),
            active: automatic.state === reviewState.active,
          })
      }
    }
  return [...events.values()].sort((a, b) => a.start - b.start)
}

export function reviewPauses(tracks: Track[], action: ReviewAction, eventId?: string) {
  const independent = new Set(getIndependentTracks(tracks))
  let next = tracks
  tracks.forEach((track, index) => {
    if (!independent.has(track)) return
    let clips = track.clips
    track.clips.forEach((clip, position) => {
      if (!clip.redactions) return
      let redactions: ClipRedaction[] | undefined
      for (const [i, edit] of clip.redactions.entries()) {
        const automatic = pendingEdit(edit)
        if (!automatic || (eventId !== undefined && eventId !== automatic.eventId)) {
          redactions?.push(edit)
          continue
        }
        redactions ??= clip.redactions.slice(0, i)
        if (action === 'remove') continue
        const state =
          action === 'approve'
            ? reviewState.approved
            : automatic.state === reviewState.active
              ? reviewState.inactive
              : reviewState.active
        redactions.push({ ...edit, automatic: { ...automatic, state } })
      }
      if (!redactions) return
      if (clips === track.clips) clips = clips.slice()
      clips[position] = { ...clip, redactions }
    })
    if (clips === track.clips) return
    if (next === tracks) next = tracks.slice()
    next[index] = { ...track, clips }
  })
  return next
}

/** Cuts are ordered, disjoint editing-frame intervals, shared across all owners. */
export function applyPauses(tracks: Track[], cuts: FrameRange[]) {
  const events = cuts.map((cut) => ({ ...cut, eventId: crypto.randomUUID() }))
  const independent = new Set(getIndependentTracks(tracks))
  return tracks.map((track) =>
    !independent.has(track)
      ? track
      : {
          ...track,
          clips: track.clips.map((clip) => {
            const start = frame(clip.outputStart),
              end = frame(clipFinish(clip))
            const added: ClipRedaction[] = []
            for (const event of events) {
              if (event.start >= end) break
              if (event.end <= start) continue
              const sourceStart = Math.max(
                clip.sourceStart,
                sourceAt(clip, Math.max(event.start, start) / rate),
              )
              const sourceEnd = Math.min(
                clip.sourceEnd,
                sourceAt(clip, Math.min(event.end, end) / rate),
              )
              if (sourceEnd > sourceStart)
                added.push({
                  id: crypto.randomUUID(),
                  sourceStart,
                  sourceEnd,
                  automatic: {
                    origin: pauseOrigin,
                    eventId: event.eventId,
                    state: reviewState.active,
                  },
                })
            }
            return added.length
              ? { ...clip, redactions: [...(clip.redactions ?? []), ...added] }
              : clip
          }),
        },
  )
}
