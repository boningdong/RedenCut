import { isDeepStrictEqual } from 'node:util'
import { inspectAlignment } from './AlignmentOrdering'
import type { AlignmentEvidence, Ordering } from './AlignmentOrdering'
import type { Output, Trial } from './SpeechMatrix'

export type Assessment = {
  evidence: AlignmentEvidence
  ordering: Ordering
  performanceValidity: 'VALID'
  alignmentOrdering: Ordering['alignmentOrdering']
}
type Observation = Assessment & { output: Output }
type FullTrial = Trial & Observation
type Pair = Ordering['pairs'][number]

export function verifyAssessment(sample: Observation) {
  if (!sample.evidence || sample.performanceValidity !== 'VALID')
    throw new Error('Missing valid alignment evidence')
  const expected = inspectAlignment(sample.evidence, sample.output)
  if (
    !isDeepStrictEqual(expected, sample.ordering) ||
    sample.alignmentOrdering !== expected.alignmentOrdering
  )
    throw new Error('Incomplete or inconsistent alignment ordering evidence')
  const words = new Map(sample.evidence.canonical.map((u) => [u.id, u.text]))
  const expectedUnits = sample.evidence.worker.map(
    ({ sourceStart, sourceEnd, granularity, transcriptUnitIds }) => ({
      sourceStart,
      sourceEnd,
      granularity,
      text: transcriptUnitIds.map((id) => words.get(id)).join(' '),
    }),
  )
  if (!isDeepStrictEqual(expectedUnits, sample.output.units))
    throw new Error('Altered alignment output')
}

function pairKey({ earlier, later }: Pair) {
  return [earlier, later].map((u) => `${u.window}:${u.first}-${u.last}`).join('/')
}

function spans(sample: Observation) {
  return {
    transcript: sample.evidence.canonical.map(({ text, kind }) => [text, kind]),
    segments: sample.output.segments.map((s) => s.text),
  }
}

export function compareOrdering(control: Observation, current: Observation) {
  const before = control.ordering,
    after = current.ordering
  const comparable = isDeepStrictEqual(spans(control), spans(current))
  const prior = new Map(before.pairs.map((p) => [pairKey(p), p]))
  const added: Pair[] = []
  const retained = []
  for (const pair of after.pairs) {
    const key = pairKey(pair)
    const match = comparable ? prior.get(key) : undefined
    if (!match) {
      added.push(pair)
      continue
    }
    prior.delete(key)
    retained.push({
      key,
      before: match,
      after: pair,
      decreaseDeltaMs: pair.decreaseMs - match.decreaseMs,
      boundaryDeltas: pair.boundaries.map((b, i) => ({
        afterWindow: b.afterWindow,
        endMs: (b.sourceEnd - match.boundaries[i].sourceEnd) * 1000,
        startMs: (b.nextStart - match.boundaries[i].nextStart) * 1000,
        gapMs: b.gapMs - match.boundaries[i].gapMs,
      })),
      containmentDelta: Number(pair.laterContainsEarlier) - Number(match.laterContainsEarlier),
    })
  }
  const keys = ({ ordering }: Observation) =>
    ordering.units.map((u) => `${u.window}:${u.first}-${u.last}`)
  const previous = new Set(keys(control)),
    actual = new Set(keys(current))
  return {
    comparable,
    unmatchedBefore: [...previous].filter((k) => !comparable || !actual.has(k)),
    unmatchedAfter: [...actual].filter((k) => !comparable || !previous.has(k)),
    countDelta: after.count - before.count,
    containedDelta: after.contained - before.contained,
    maxDecreaseDeltaMs: after.maxDecreaseMs - before.maxDecreaseMs,
    added,
    removed: [...prior.values()],
    retained,
  }
}

function metrics({ count, contained, maxDecreaseMs, affectedBoundaries }: Ordering) {
  return { count, contained, maxDecreaseMs, affectedBoundaries }
}

function totals(samples: FullTrial[]) {
  const measured = samples.filter((s) => s.round > 0)
  const values = measured.map((s) => metrics(s.ordering))
  const distribution = (numbers: number[]) => {
    const sorted = [...numbers].sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    return {
      min: sorted[0],
      median: (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2,
      max: sorted.at(-1)!,
    }
  }
  const counts = distribution(values.map((v) => v.count))
  const decreases = distribution(values.map((v) => v.maxDecreaseMs))
  return {
    affectedTrials: values.filter((v) => v.count).length,
    pairTotal: values.reduce((n, v) => n + v.count, 0),
    containedTotal: values.reduce((n, v) => n + v.contained, 0),
    countMin: counts.min,
    countMedian: counts.median,
    countMax: counts.max,
    decreaseMinMs: decreases.min,
    decreaseMedianMs: decreases.median,
    decreaseMaxMs: decreases.max,
  }
}

export function orderingText(label: string, observation: Assessment) {
  const { ordering } = observation
  return [
    `${label}: performanceValidity: ${observation.performanceValidity}; alignmentOrdering: ${observation.alignmentOrdering}`,
    `Inversions: ${ordering.count}; contained: ${ordering.contained}; maximum decrease (ms): ${ordering.maxDecreaseMs}; boundaries after: ${ordering.affectedBoundaries.join(', ') || 'none'}; unaligned: ${ordering.unalignedCount}`,
    ...ordering.pairs.map(
      (p) => `Units ${p.earlier.unit} and ${p.later.unit}: ${JSON.stringify(p)}`,
    ),
  ].join('\n')
}

export function orderingReport(samples: FullTrial[], control: FullTrial, smoke?: Observation) {
  for (const sample of samples) verifyAssessment(sample)
  if (smoke) verifyAssessment(smoke)
  const baseline = totals(samples.filter((s) => s.name === control.name))
  const trials = samples.map((s) => ({
    name: s.name,
    round: s.round,
    alignmentOrdering: s.alignmentOrdering,
    ...metrics(s.ordering),
    vsControl: compareOrdering(control, s),
  }))
  const configurations = samples
    .filter((s) => s.round === 0)
    .map(({ name, device }) => {
      const group = samples.filter((s) => s.name === name)
      const stats = totals(group)
      const vsCpu4 = Object.fromEntries(
        Object.entries(stats).map(([k, v]) => [k, v - baseline[k as keyof typeof baseline]]),
      )
      const failed =
        group.some((s) => s.alignmentOrdering === 'FAIL') ||
        (device === 0 && smoke?.alignmentOrdering === 'FAIL')
      return {
        name,
        performanceValidity: 'VALID',
        alignmentOrdering: failed ? 'FAIL' : 'NO_INVERSION_OBSERVED',
        measured: group
          .filter((s) => s.round > 0)
          .map((s) => ({ round: s.round, ...metrics(s.ordering) })),
        stats,
        vsCpu4,
      }
    })
  const alignmentOrdering =
    configurations.some((c) => c.alignmentOrdering === 'FAIL') ||
    smoke?.alignmentOrdering === 'FAIL'
      ? 'FAIL'
      : 'NO_INVERSION_OBSERVED'
  const text = [
    `Full matrix performanceValidity: VALID; alignmentOrdering: ${alignmentOrdering}`,
    smoke ? orderingText('Smoke (excluded)', smoke) : 'Smoke evidence not linked; matrix only.',
    'Measured configurations (deltas vs measured cpu-4; warm-ups excluded):',
    ...configurations.map((c) => `${c.name}: ${JSON.stringify(c)}`),
    'Trials (differences vs cpu-4 round 1):',
    ...samples.map(
      (s, i) =>
        `${orderingText(`${s.name} ${s.round ? `round ${s.round}` : 'warm-up (excluded)'}`, s)}\nChanges: ${JSON.stringify(trials[i].vsControl)}`,
    ),
  ].join('\n')
  return {
    performanceValidity: 'VALID',
    alignmentOrdering,
    ordering: { smoke: smoke?.ordering ?? null, configurations, trials },
    text,
  }
}
