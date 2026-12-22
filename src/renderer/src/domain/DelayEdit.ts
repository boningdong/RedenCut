import { clipFinish, frame, pauses, rate, sourceAt, type Pause } from '@shared/ClipTime'
import type { Clip, Track } from '@shared/ProjectTypes'

export interface DelayEdit {
  base: Track[]
  trackId: string
  clipId: string
  id: string
  start: number
  frames: number
  all: boolean
  previous?: Pause
}

export function clipAt(track: Track, start: number, preferred?: string) {
  const eligible = track.clips.filter(
    (c) => frame(c.outputStart) <= start && frame(clipFinish(c)) >= start,
  )
  return (
    eligible.find((c) => c.id === preferred) ??
    eligible.find((c) => frame(c.outputStart) === start) ??
    eligible[0]
  )
}

export function beginDelay(
  base: Track[],
  selected: string | null,
  preferred: string | null,
  start: number,
  frames: number,
  id: string,
): DelayEdit | undefined {
  const master =
    base.find((t) => selected && t.mixLink?.stemTrackIds.includes(selected)) ??
    base.find((t) => t.id === selected) ??
    (!selected ? base[0] : undefined)
  if (!master) return
  const clip = clipAt(master, start, preferred ?? undefined)
  if (!clip) return
  return { base, trackId: master.id, clipId: clip.id, id, start, frames, all: false }
}

function closeGap(clip: Clip, edit: DelayEdit): Clip {
  const old = edit.previous
  if (!old || !(old.trackIds ?? [edit.trackId]).includes(clip.trackId)) return clip
  if (clip.delays?.some((d) => d.id === edit.id)) {
    const delays = clip.delays.filter((d) => d.id !== edit.id)
    return { ...clip, delays: delays.length ? delays : undefined }
  }
  return frame(clip.outputStart) >= old.end
    ? { ...clip, outputStart: clip.outputStart - old.frames / rate }
    : clip
}

export function planDelay(edit: DelayEdit, remove = false): { tracks?: Track[]; blocker?: Clip } {
  const { base, trackId, clipId, frames, start, id } = edit
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    (!remove &&
      (!Number.isSafeInteger(frames) || frames <= 0 || !Number.isSafeInteger(start + frames)))
  )
    return {}
  const master = base.find((t) => t.id === trackId)
  if (!master) return {}
  const trackIds = edit.all
    ? (edit.previous?.trackIds ?? base.map((t) => t.id))
    : [trackId, ...(master.mixLink?.stemTrackIds ?? [])]
  const result: Track[] = []
  for (const track of base) {
    if (!trackIds.includes(track.id) && !edit.previous?.trackIds?.includes(track.id)) {
      result.push(track)
      continue
    }
    const closed = edit.previous ? track.clips.map((c) => closeGap(c, edit)) : track.clips
    const insert = !remove && trackIds.includes(track.id)
    const owner = insert
      ? clipAt({ ...track, clips: closed }, start, track.id === trackId ? clipId : undefined)
      : undefined
    if (insert && track.id === trackId && owner?.id !== clipId) return {}
    const clips: Clip[] = []
    for (const [index, clip] of closed.entries()) {
      let next = clip
      if (insert && clip === owner) {
        const sourceFrame = frame(sourceAt(clip, start / rate))
        const existing = pauses(clip)
        if (existing.some((p) => p.start < start && p.end > start)) return {}
        const delays = [...(clip.delays ?? [])]
        const following = existing.find((p) => p.start >= start)
        const at = following
          ? delays.findIndex((d) => d.id === following.id)
          : delays.findIndex((d) => d.sourceFrame > sourceFrame)
        delays.splice(at < 0 ? delays.length : at, 0, { id, sourceFrame, frames, trackIds })
        next = { ...clip, delays }
      } else if (insert && frame(clip.outputStart) >= start) {
        next = { ...clip, outputStart: clip.outputStart + frames / rate }
      }
      const original = track.clips[index]
      if (
        next.delays === original.delays &&
        frame(next.outputStart) === frame(original.outputStart)
      )
        next = original
      if (original.locked && next !== original) return { blocker: original }
      clips.push(next)
    }
    result.push({ ...track, clips })
  }
  return { tracks: result }
}
