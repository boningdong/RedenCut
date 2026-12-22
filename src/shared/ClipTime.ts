import type { Clip, Delay } from './ProjectTypes'

type Timing = Pick<Clip, 'outputStart' | 'sourceStart' | 'sourceEnd' | 'delays'>
export const rate = 48000
export const frame = (seconds: number) => Math.round(seconds * rate)
export interface Pause extends Delay {
  start: number
  end: number
  cumulative: number
}
const cache = new WeakMap<Timing, Pause[]>()
const empty: Pause[] = []

/** Immutable clip snapshots share this index across paint, seek and render planning. */
export function pauses(clip: Timing): readonly Pause[] {
  if (!clip.delays?.length) return empty
  const cached = cache.get(clip)
  if (cached) return cached
  const result: Pause[] = []
  let cumulative = 0
  const origin = frame(clip.outputStart) - frame(clip.sourceStart)
  for (const delay of clip.delays) {
    if (delay.sourceFrame < frame(clip.sourceStart) || delay.sourceFrame > frame(clip.sourceEnd))
      continue
    const start = origin + delay.sourceFrame + cumulative
    cumulative += delay.frames
    result.push({ ...delay, start, end: start + delay.frames, cumulative })
  }
  cache.set(clip, result)
  return result
}

function lastBefore(items: readonly Pause[], key: 'sourceFrame' | 'start', value: number) {
  let lo = 0,
    hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (items[mid][key] <= value) lo = mid + 1
    else hi = mid
  }
  return items[lo - 1]
}
export function timelineFrame(clip: Timing, source: number, before = false) {
  return (
    frame(clip.outputStart) +
    source -
    frame(clip.sourceStart) +
    (lastBefore(pauses(clip), 'sourceFrame', source - Number(before))?.cumulative ?? 0)
  )
}
export function atSource(clip: Timing, source: number, before = false) {
  return clip.delays?.length
    ? timelineFrame(clip, frame(source), before) / rate
    : clip.outputStart + (source - clip.sourceStart)
}
export function sourceAt(clip: Timing, time: number) {
  if (!clip.delays?.length) return clip.sourceStart + (time - clip.outputStart)
  const target = frame(time)
  const item = lastBefore(pauses(clip), 'start', target)
  if (item && target < item.end) return item.sourceFrame / rate
  return (
    (target - frame(clip.outputStart) + frame(clip.sourceStart) - (item?.cumulative ?? 0)) / rate
  )
}
export const clipFinish = (clip: Timing) => atSource(clip, clip.sourceEnd)
export const clipLength = (clip: Timing) =>
  clip.delays?.length ? clipFinish(clip) - clip.outputStart : clip.sourceEnd - clip.sourceStart
