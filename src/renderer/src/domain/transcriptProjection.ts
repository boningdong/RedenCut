import { atSource } from '@shared/ClipTime'
import { getIndependentTracks, resolveSourceSpans } from '@shared/SourceRouting'
import { hasValidatedTiming } from './transcriptReliability'
import {
  clipRedactionRanges,
  isActiveRedaction,
  mergeSourceIntervals,
  redactionRangeCoverage,
  type SourceInterval,
} from '@shared/ClipRedactions'
import type { Clip, TrackContent } from '@shared/ProjectTypes'
import type { RendererSpeechAnalysis, TranscriptUnit, SpeakerId } from '@shared/speech.types'
import { indexTranscriptSources, type IndexedTranscriptSource } from './TranscriptSourceIndex'

/** An occurrence is the unit as heard through one current timeline clip. */
export interface TranscriptOccurrence {
  /** Rendering continuity can survive a split; commands still use the exact occurrence ID. */
  wordKey?: string
  projectionBounds?: { sourceStart: number; sourceEnd: number }
  replacement?: { track: TrackContent; clip: Clip; sourceOffset: number }
  id: string
  scopeId: string
  analysis: RendererSpeechAnalysis
  track: TrackContent
  clip: Clip
  unit: TranscriptUnit
  sourceStart: number | null
  sourceEnd: number | null
  outputStart: number | null
  outputEnd: number | null
  orderTime: number
  leadingSpace: boolean
  partial: boolean
  muted: boolean
  redaction?: 'none' | 'partial' | 'full'
  speakerId?: SpeakerId
  contextSpeakerId?: SpeakerId
  ambiguous: boolean
  timingOrigin?: RendererSpeechAnalysis['alignment']['acousticEditUnits'][number]['timingOrigin']
  acousticUnitSize?: number
}
export interface TranscriptOverlap {
  start: number
  end: number
  trackIds: string[]
}

function projectRawTranscript(
  indexed: ReturnType<typeof indexTranscriptSources>,
  tracks: TrackContent[],
): TranscriptOccurrence[] {
  const result: TranscriptOccurrence[] = []
  const solo = tracks.some((track) => track.solo)
  for (const track of tracks)
    for (const clip of track.clips) {
      const indexData = indexed.get(clip.audioSourceId)
      if (!indexData) continue
      for (const unit of projectClipTranscript(
        indexData,
        track,
        clip,
        solo,
        clipRedactionRanges(clip),
      )) {
        result.push(unit)
      }
    }
  return result
}

// Both ordinary and routed clips supply sorted, merged intervals.
function projectedCoverage(ranges: readonly SourceInterval[], start: number, end: number) {
  let lo = 0,
    hi = ranges.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (ranges[mid].end <= start) lo = mid + 1
    else hi = mid
  }
  let stop = lo
  while (stop < ranges.length && ranges[stop].start < end) stop++
  return stop === lo ? 'none' : redactionRangeCoverage(ranges.slice(lo, stop), start, end)
}

function* projectClipTranscript(
  { analysis, index }: IndexedTranscriptSource,
  track: TrackContent,
  clip: Clip,
  solo: boolean,
  redactions: readonly SourceInterval[],
): Generator<TranscriptOccurrence> {
  const scopeId = JSON.stringify([
    analysis.audioSourceId,
    analysis.analysisRevisionId,
    track.id,
    clip.id,
  ])
  const serializedScope = JSON.stringify(scopeId)
  const validated = hasValidatedTiming(analysis)
  for (const { unit, serializedId, acoustic, anchor, leadingSpace } of index.wordsInRange(
    clip.sourceStart,
    clip.sourceEnd,
  )) {
    const sourceStart = acoustic ? Math.max(acoustic.sourceStart, clip.sourceStart) : null
    const sourceEnd = acoustic ? Math.min(acoustic.sourceEnd, clip.sourceEnd) : null
    const outputStart = sourceStart === null ? null : atSource(clip, sourceStart)
    const outputEnd = sourceEnd === null ? null : atSource(clip, sourceEnd, true)
    const orderTime =
      outputStart ??
      (anchor ? atSource(clip, Math.max(anchor.sourceStart, clip.sourceStart)) : clip.outputStart)
    const speaker = acoustic ? index.attribution.get(acoustic.id) : undefined
    const context = !acoustic && anchor ? index.attribution.get(anchor.id) : undefined
    const redaction =
      redactions.length && sourceStart !== null && sourceEnd !== null
        ? projectedCoverage(redactions, sourceStart, sourceEnd)
        : 'none'
    yield {
      id: `[${serializedScope},${serializedId}]`,
      wordKey: unit.id,
      scopeId,
      analysis,
      track,
      clip,
      unit,
      sourceStart,
      sourceEnd,
      outputStart: validated ? outputStart : null,
      outputEnd: validated ? outputEnd : null,
      orderTime,
      leadingSpace,
      partial: Boolean(
        acoustic && (sourceStart !== acoustic.sourceStart || sourceEnd !== acoustic.sourceEnd),
      ),
      redaction,
      muted: clip.muted || track.muted || (solo && !track.solo) || redaction === 'full',
      speakerId: speaker?.ambiguous ? undefined : speaker?.speakerId,
      contextSpeakerId: context?.ambiguous ? undefined : context?.speakerId,
      ambiguous: speaker?.ambiguous ?? false,
      timingOrigin: acoustic?.timingOrigin,
      acousticUnitSize: acoustic?.transcriptUnitIds.length,
    }
  }
}

function indexTranscriptWords(units: TranscriptOccurrence[]) {
  const wordsByKey = new Map<string, TranscriptOccurrence>()
  const repeatedUnitIds = new Set<string>()
  let ordered = true
  let previousTime = -Infinity
  for (const occurrence of units) {
    const unitId = occurrence.unit.id
    const first = wordsByKey.get(unitId)
    if (first) {
      if (!repeatedUnitIds.has(unitId)) {
        repeatedUnitIds.add(unitId)
        first.wordKey = first.id
        wordsByKey.set(first.id, first)
      }
      occurrence.wordKey = occurrence.id
    }
    wordsByKey.set(transcriptWordKey(occurrence), occurrence)
    if (occurrence.orderTime < previousTime) ordered = false
    previousTime = occurrence.orderTime
  }
  for (const key of repeatedUnitIds) wordsByKey.delete(key)
  if (!ordered) units.sort((a, b) => a.orderTime - b.orderTime)
  return { units, wordsByKey }
}

export function transcriptWordKey(unit: TranscriptOccurrence): string {
  return unit.wordKey ?? unit.id
}

/** Substitute source occurrences while retaining the actual master as the edit owner. */
export function projectTranscript(analyses: RendererSpeechAnalysis[], tracks: TrackContent[]) {
  const indexed = indexTranscriptSources(analyses)
  if (!tracks.some((track) => track.mixLink)) {
    return indexTranscriptWords(projectRawTranscript(indexed, tracks))
  }
  const independent = getIndependentTracks(tracks)
  const solo = independent.some((track) => track.solo)
  const result: TranscriptOccurrence[] = []
  for (const master of independent) {
    if (!master.mixLink) {
      result.push(
        ...projectRawTranscript(indexed, [
          { ...master, muted: master.muted || (solo && !master.solo) },
        ]),
      )
      continue
    }
    for (const masterClip of master.clips) {
      const spans = resolveSourceSpans(
        tracks,
        masterClip,
        masterClip.sourceStart,
        masterClip.sourceEnd,
      )
      let masterRedactions: SourceInterval[] | undefined
      for (const span of spans) {
        const indexData = indexed.get(span.audioSourceId)
        if (!indexData) continue
        // Routing can round past a trimmed clip edge; narrow to each span after translation.
        masterRedactions ??= mergeSourceIntervals(
          (masterClip.redactions ?? []).filter(isActiveRedaction).map((range) => ({
            start: range.sourceStart,
            end: range.sourceEnd,
          })),
        )
        const sourceTrack = tracks.find((track) => track.id === span.trackId)!
        const sourceClip = sourceTrack.clips.find((clip) => clip.id === span.clipId)!
        const sourceOffset = span.masterSourceStart - span.sourceStart
        const replacement = span.trackId !== master.id
        const virtualClip: Clip = {
          ...sourceClip,
          sourceStart: span.sourceStart,
          sourceEnd: span.sourceEnd,
          outputStart: atSource(masterClip, span.masterSourceStart, true),
          muted: masterClip.muted,
          redactions: masterClip.redactions?.map((redaction) => ({
            ...redaction,
            sourceStart: redaction.sourceStart - sourceOffset,
            sourceEnd: redaction.sourceEnd - sourceOffset,
          })),
        }
        const virtualTrack: TrackContent = {
          ...sourceTrack,
          clips: [virtualClip],
          muted: master.muted || (solo && !master.solo),
          solo: master.solo,
        }
        const redactions = masterRedactions
          .map((range) => ({
            start: Math.max(span.sourceStart, range.start - sourceOffset),
            end: Math.min(span.sourceEnd, range.end - sourceOffset),
          }))
          .filter((range) => range.end > range.start)
        for (const unit of projectClipTranscript(
          indexData,
          virtualTrack,
          virtualClip,
          solo,
          redactions,
        )) {
          const scopeId = JSON.stringify([
            unit.scopeId,
            master.id,
            masterClip.id,
            span.masterSourceStart,
            span.masterSourceEnd,
          ])
          result.push({
            ...unit,
            scopeId,
            id: JSON.stringify([scopeId, unit.unit.id]),
            clip: replacement ? virtualClip : masterClip,
            projectionBounds: { sourceStart: span.sourceStart, sourceEnd: span.sourceEnd },
            ...(replacement
              ? { replacement: { track: master, clip: masterClip, sourceOffset } }
              : {}),
          })
        }
      }
    }
  }
  return indexTranscriptWords(result)
}

/** Half-open intervals ensure adjacent turns never count as simultaneous speech. */
export function findTranscriptOverlaps(units: TranscriptOccurrence[]): TranscriptOverlap[] {
  const audible = (u: TranscriptOccurrence) =>
    !u.muted && u.unit.kind === 'speech' && u.outputStart !== null && u.outputEnd !== null
  let firstTrack: string | undefined
  const multipleTracks = units.some((unit) => {
    if (!audible(unit)) return false
    firstTrack ??= unit.track.id
    return unit.track.id !== firstTrack
  })
  if (!multipleTracks) return []
  const events = units
    .filter(audible)
    .flatMap((u) => [
      { time: u.outputStart!, trackId: u.track.id, delta: 1 },
      { time: u.outputEnd!, trackId: u.track.id, delta: -1 },
    ])
    .sort((a, b) => a.time - b.time)
  const active = new Map<string, number>()
  const result: TranscriptOverlap[] = []
  let index = 0
  while (index < events.length) {
    const start = events[index].time
    while (index < events.length && events[index].time === start) {
      const event = events[index++],
        count = (active.get(event.trackId) ?? 0) + event.delta
      if (count) active.set(event.trackId, count)
      else active.delete(event.trackId)
    }
    if (index === events.length || active.size < 2) continue
    const end = events[index].time,
      trackIds = [...active.keys()].sort(),
      previous = result[result.length - 1]
    if (previous && previous.end === start && previous.trackIds.join('\0') === trackIds.join('\0'))
      previous.end = end
    else result.push({ start, end, trackIds })
  }
  return result
}
