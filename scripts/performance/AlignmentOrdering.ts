import { isDeepStrictEqual } from 'node:util'
import type { Interval, Transcript } from './SpeechMatrix'

type Member = { id: string; text: string; kind: 'speech' | 'punctuation' }
type Unit = Interval & { transcriptUnitIds: string[]; granularity: string; timingOrigin?: string }
type Segment = Transcript['segments'][number]

export interface AlignmentEvidence {
  duration: number
  canonical: Member[]
  segments: Segment[]
  worker: Unit[]
  attributionInput: Unit[]
  artifact: Unit[]
  unaligned: string[]
}

// Match the installed worker's compact(), partition_units() and prepare_segments().
// Python str.split also treats the four information separators as whitespace.
const compact = (text: string) =>
  text
    .normalize('NFC')
    .replace(/\p{White_Space}/gu, '')
    .replaceAll('\u001c', '')
    .replaceAll('\u001d', '')
    .replaceAll('\u001e', '')
    .replaceAll('\u001f', '')

function partition({ canonical, segments, duration }: AlignmentEvidence, transcript: Transcript) {
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    !segments.length ||
    !isDeepStrictEqual(segments, transcript.segments) ||
    compact(segments.map((s) => s.text).join('')) !== compact(transcript.text)
  )
    throw new Error('Alignment recognition evidence mismatch')
  const positions = new Map<string, { position: number; window: number; kind: Member['kind'] }>()
  let cursor = 0
  const windows = segments.map(({ text, sourceStart, sourceEnd }, index) => {
    const length = sourceEnd - sourceStart
    if (
      !(
        Number.isFinite(sourceStart) &&
        Number.isFinite(sourceEnd) &&
        sourceStart >= 0 &&
        sourceEnd <= duration &&
        length > 0 &&
        length <= 30
      ) ||
      (index > 0 && sourceStart < segments[index - 1].sourceEnd)
    )
      throw new Error(
        `Invalid recognition window ${index + 1}: ${sourceStart}..${sourceEnd} / ${duration}`,
      )
    const target = compact(text)
    let value = ''
    while (value.length < target.length && cursor < canonical.length) {
      const member = canonical[cursor++]
      const token = compact(member.text)
      if (!token || !member.id || positions.has(member.id))
        throw new Error(`Invalid or duplicate transcript member ${cursor}`)
      positions.set(member.id, { position: cursor, window: index + 1, kind: member.kind })
      value += token
    }
    if (!target || value !== target)
      throw new Error(`Alignment partition mismatch at window ${index + 1}, position ${cursor}`)
    const padding = Math.min(0.25, (30 - length) / 2)
    return {
      window: index + 1,
      sourceStart,
      sourceEnd,
      padded: {
        sourceStart: Math.max(0, sourceStart - padding),
        sourceEnd: Math.min(duration, sourceEnd + padding),
      },
    }
  })
  if (cursor !== canonical.length)
    throw new Error(`Incomplete alignment partition after position ${cursor}`)
  return { windows, positions }
}

function projection({
  sourceStart,
  sourceEnd,
  transcriptUnitIds,
  granularity,
  timingOrigin,
}: Unit) {
  return { sourceStart, sourceEnd, transcriptUnitIds, granularity, timingOrigin }
}

function validate(e: AlignmentEvidence, transcript: Transcript) {
  const { windows, positions } = partition(e, transcript)
  const { worker, attributionInput, artifact, duration } = e
  if (
    !worker.length ||
    worker.length !== attributionInput.length ||
    worker.length !== artifact.length
  )
    throw new Error('Empty alignment or inconsistent projection lengths')
  const remaining = new Map([...positions].filter(([, member]) => member.kind === 'speech'))
  function consume(id: string, where: string) {
    const member = remaining.get(id)
    if (!member) throw new Error(`Unknown, repeated or non-speech alignment member at ${where}`)
    remaining.delete(id)
    return member
  }
  let lastPosition = 0
  let previousStart = 0
  let previousWindow = 0
  const units = worker.map((raw, index) => {
    const unit = index + 1
    const { sourceStart, sourceEnd, timingOrigin, granularity, transcriptUnitIds } = raw
    if (
      !isDeepStrictEqual(projection(raw), projection(attributionInput[index])) ||
      !isDeepStrictEqual(projection(raw), projection(artifact[index]))
    )
      throw new Error(`Alignment projection mismatch at unit ${unit}: ${sourceStart}..${sourceEnd}`)
    if (!(
      Number.isFinite(sourceStart) &&
      Number.isFinite(sourceEnd) &&
      sourceStart >= 0 &&
      sourceStart < sourceEnd &&
      sourceEnd <= duration
    ))
      throw new Error(`Invalid alignment unit ${unit}: ${sourceStart}..${sourceEnd} / ${duration}`)
    const members = transcriptUnitIds.map((id) => consume(id, `unit ${unit}`))
    const first = members[0]
    if (
      !first ||
      first.position <= lastPosition ||
      members.some((m, i) => m.position !== first.position + i || m.window !== first.window)
    )
      throw new Error(`Invalid transcript order or window membership at alignment unit ${unit}`)
    const window = first.window
    if (previousWindow === window && sourceStart < previousStart)
      throw new Error(
        `Alignment starts decrease within window ${window}, units ${index} and ${unit}: ${previousStart} > ${sourceStart}`,
      )
    lastPosition = first.position + members.length - 1
    previousWindow = window
    previousStart = sourceStart
    return {
      unit,
      window,
      first: first.position,
      last: lastPosition,
      sourceStart,
      sourceEnd,
      granularity,
      timingOrigin: timingOrigin ?? null,
    }
  })
  const unalignedPositions = e.unaligned.map((id, i) => consume(id, `unaligned ${i + 1}`).position)
  if (remaining.size)
    throw new Error(
      `Missing alignment membership at position ${remaining.values().next().value?.position}`,
    )
  return { windows, units, unalignedPositions, unalignedCount: unalignedPositions.length }
}

function contains(outer: Interval, inner: Interval) {
  return outer.sourceStart <= inner.sourceStart && outer.sourceEnd >= inner.sourceEnd
}

type Validated = ReturnType<typeof validate>
type Located = Validated['units'][number]
function inversion(a: Located, b: Located, windows: Validated['windows']) {
  const left = windows[a.window - 1],
    right = windows[b.window - 1]
  const shared = {
    sourceStart: Math.max(left.padded.sourceStart, right.padded.sourceStart),
    sourceEnd: Math.min(left.padded.sourceEnd, right.padded.sourceEnd),
  }
  const describe = (unit: Located, window: typeof left) => ({
    ...unit,
    recognition: window,
    insideRecognition: contains(window, unit),
    insidePadded: contains(window.padded, unit),
    insideShared: contains(shared, unit),
  })
  const boundaries = windows.slice(a.window - 1, b.window - 1).map(({ window, sourceEnd }) => {
    const nextStart = windows[window].sourceStart
    return { afterWindow: window, sourceEnd, nextStart, gapMs: (nextStart - sourceEnd) * 1000 }
  })
  return {
    earlier: describe(a, left),
    later: describe(b, right),
    boundaries,
    sharedContext: shared.sourceStart < shared.sourceEnd ? shared : null,
    decreaseMs: (a.sourceStart - b.sourceStart) * 1000,
    overlapMs: Math.max(0, Math.min(a.sourceEnd, b.sourceEnd) - a.sourceStart) * 1000,
    earlierContainsLater: contains(a, b),
    laterContainsEarlier: contains(b, a),
  }
}

export function inspectAlignment(e: AlignmentEvidence, transcript: Transcript) {
  const verified = validate(e, transcript)
  const { units, windows } = verified
  const pairs: ReturnType<typeof inversion>[] = []
  let maxDecreaseMs = 0
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) {
      if (units[i].sourceStart <= units[j].sourceStart) continue
      const pair = inversion(units[i], units[j], windows)
      pairs.push(pair)
      maxDecreaseMs = Math.max(maxDecreaseMs, pair.decreaseMs)
    }
  }
  return {
    ...verified,
    pairs,
    count: pairs.length,
    maxDecreaseMs,
    contained: pairs.filter((p) => p.laterContainsEarlier || p.earlierContainsLater).length,
    affectedBoundaries: [...new Set(pairs.flatMap((p) => p.boundaries.map((b) => b.afterWindow)))],
    alignmentOrdering: pairs.length ? ('FAIL' as const) : ('NO_INVERSION_OBSERVED' as const),
  }
}

export type Ordering = ReturnType<typeof inspectAlignment>
