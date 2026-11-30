import type { TranscriptOccurrence } from './transcriptProjection'

/** Timing intervals shared by word highlighting and the transcript's scroll controls. */
export function indexTranscriptPlayback(units: TranscriptOccurrence[]) {
  const entries: Array<{ unit: TranscriptOccurrence; start: number; end: number; maxEnd: number }> =
    []
  let ordered = true
  for (const unit of units) {
    const { outputStart, outputEnd } = unit
    if (unit.unit.kind !== 'speech' || unit.muted || outputStart === null || outputEnd === null)
      continue
    if (entries.length && entries[entries.length - 1].start > outputStart) ordered = false
    entries.push({ unit, start: outputStart, end: outputEnd, maxEnd: -Infinity })
  }
  if (!ordered) entries.sort((a, b) => a.start - b.start)
  let maxEnd = -Infinity
  for (const entry of entries) {
    maxEnd = Math.max(maxEnd, entry.end)
    entry.maxEnd = maxEnd
  }
  return {
    entries,
    *activeAt(time: number) {
      let low = 0
      let high = entries.length
      while (low < high) {
        const middle = (low + high) >>> 1
        if (entries[middle].start <= time) low = middle + 1
        else high = middle
      }
      for (let index = low - 1; index >= 0 && entries[index].maxEnd > time; index--) {
        const { unit, end } = entries[index]
        if (end > time) yield unit
      }
    },
  }
}
