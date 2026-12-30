import assert from 'node:assert/strict'
import test from 'node:test'
import { resolve } from 'node:path'
import { inspectAlignment } from './AlignmentOrdering'
import type { AlignmentEvidence } from './AlignmentOrdering'
import { compareOrdering, orderingText, verifyAssessment } from './OrderingReport'
import { schedule, Settings, summarize, validateIntervals } from './SpeechMatrix'
import { measureTrial, smoke } from './SpeechTrial'
import type { AlignmentTrace } from './SpeechTrial'
import { parseTranscript } from './WhisperBenchmark'
import type { SpeechWorkerRequest, SpeechWorkerResult } from '../../src/shared/speechWorker.types'

const settings = Settings.parse(
  Object.fromEntries([
    ...[
      'audio',
      'cpu',
      'vulkan',
      'model',
      'worker',
      'python',
      'ffprobe',
      'alignment',
      'nltk',
      'diarization',
      'output',
    ].map((k) => [k, resolve(k)]),
    ['revision', 'fixture'],
    ['language', 'zh'],
  ]),
)
const plan = schedule(settings)

function fixture(starts = [0.9, 0.8, 2.1], texts = ['甲', '甲', '乙']) {
  const canonical = texts.map((text, i) => ({ text, id: `id-${i}`, kind: 'speech' as const }))
  const segments = texts.map((text, i) => ({ text, sourceStart: i, sourceEnd: i + 1 }))
  const worker = starts.map((sourceStart, i) => ({
    sourceStart,
    sourceEnd: sourceStart + 0.25,
    transcriptUnitIds: [canonical[i].id],
    granularity: 'character',
    timingOrigin: 'aligned',
  }))
  return {
    duration: texts.length,
    segments,
    canonical,
    worker,
    artifact: structuredClone(worker),
    attributionInput: structuredClone(worker),
    unaligned: [],
  } satisfies AlignmentEvidence
}

function assess(evidence: AlignmentEvidence) {
  const output = {
    segments: evidence.segments,
    text: evidence.segments.map((s) => s.text).join(' '),
    units: evidence.worker.map(({ sourceStart, sourceEnd, granularity, transcriptUnitIds }) => ({
      sourceStart,
      sourceEnd,
      granularity,
      text: transcriptUnitIds
        .map((id) => evidence.canonical.find((m) => m.id === id)?.text)
        .join(' '),
    })),
    turns: [
      { sourceStart: 0, sourceEnd: 1, speakerLabel: 'a' },
      { sourceStart: 1, sourceEnd: 2, speakerLabel: 'b' },
    ],
  }
  const ordering = inspectAlignment(evidence, output)
  return {
    output,
    evidence,
    ordering,
    alignmentOrdering: ordering.alignmentOrdering,
    performanceValidity: 'VALID' as const,
  }
}

void test('synthetic 322/323 inversion survives attribution and fails ordering only in smoke and measured output', async () => {
  assert.equal(settings.mode, 'full')
  const duration = 81.48375
  const fingerprint = { sha256: 'a'.repeat(64), byteLength: 10, modifiedTimeMs: 10 }
  const transcription = Array.from({ length: 43 }, (_, i) => ({
    text: '甲'.repeat(i === 41 ? 35 : i === 42 ? 33 : 7),
    offsets: {
      from: i === 42 ? 73240 : i * 1700,
      to: i === 41 ? 73240 : i === 42 ? 81040 : (i + 1) * 1700,
    },
  }))
  const result = parseTranscript(
    { result: { language: 'zh' }, transcription },
    settings,
    duration,
    [],
  )
  const recognize = async () => ({ result, observed: 'Vulkan0' })
  const provenance = { ...result.provenance, engineId: 'whisperx', modelVersion: 'fixture' }
  const run = async (request: SpeechWorkerRequest): Promise<SpeechWorkerResult> => {
    if (request.phase === 'diarization')
      return {
        phase: 'diarization',
        diarization: {
          turns: [
            { speakerLabel: 'A', sourceStart: 0, sourceEnd: 40 },
            { speakerLabel: 'B', sourceStart: 40, sourceEnd: 81 },
          ],
          provenance: { ...provenance, engineId: 'pyannote.audio' },
        },
      }
    const units = request.transcriptUnits!.map(({ id }, i) => {
      const [sourceStart, sourceEnd] =
        i === 321
          ? [73.107, 73.127]
          : i === 322
            ? [73.091, 73.314]
            : i > 322
              ? [73.4 + (i - 323) * 0.1, 73.45 + (i - 323) * 0.1]
              : i >= 287
                ? [69.7 + (i - 287) * 0.09, 69.75 + (i - 287) * 0.09]
                : [
                    Math.floor(i / 7) * 1.7 + (i % 7) * 0.2,
                    Math.floor(i / 7) * 1.7 + (i % 7) * 0.2 + 0.1,
                  ]
      return {
        transcriptUnitIds: [id],
        sourceStart,
        sourceEnd,
        granularity: 'character' as const,
        timingOrigin: 'aligned' as const,
      }
    })
    return { phase: 'alignment', alignment: { units, unalignedTranscriptUnitIds: [], provenance } }
  }
  const ticks = [0, 1, 3, 5, 9, 10, 18, 20]
  const sample = await measureTrial(
    settings,
    plan[4],
    fingerprint,
    duration,
    recognize,
    { run },
    [],
    () => ticks.shift()!,
  )
  assert.deepEqual(sample.times, { recognition: 2, alignment: 4, diarization: 8, total: 20 })
  const check = await smoke(settings, fingerprint, duration, recognize, { run }, [])
  const trace: AlignmentTrace = {}
  const unorderedSpeakers = async (request: SpeechWorkerRequest) => {
    const response = await run(request)
    if (response.diarization && 'turns' in response.diarization)
      response.diarization.turns.reverse()
    return response
  }
  await assert.rejects(
    smoke(settings, fingerprint, duration, recognize, { run: unorderedSpeakers }, [], trace),
    /diarization interval 2/,
  )
  assert.equal(trace.ordering?.alignmentOrdering, 'FAIL')
  assert.equal(trace.evidence?.worker.length, 355)
  assert.equal('times' in check, false)
  for (const observation of [check, sample]) {
    verifyAssessment(observation)
    verifyAssessment(JSON.parse(JSON.stringify(observation)))
    assert.equal(observation.ordering.units.length, 355)
    assert.equal(observation.analysis.attribution.completed, 355)
    assert.equal(observation.performanceValidity, 'VALID')
    assert.equal(observation.alignmentOrdering, 'FAIL')
    assert.equal(observation.ordering.count, 1)
    assert.equal(observation.ordering.contained, 1)
    const [p] = observation.ordering.pairs
    assert.deepEqual(
      [p.earlier.unit, p.later.unit, p.earlier.window, p.later.window],
      [322, 323, 42, 43],
    )
    assert.deepEqual(p.boundaries, [
      { afterWindow: 42, sourceEnd: 73.24, nextStart: 73.24, gapMs: 0 },
    ])
    assert.ok(Math.abs(p.decreaseMs - 16) < 1e-9 && Math.abs(p.overlapMs - 20) < 1e-9)
    assert.ok(p.laterContainsEarlier && p.earlier.insideShared && p.later.insideShared)
    assert.equal(p.later.insideRecognition, false)
    for (const units of [
      observation.evidence.worker,
      observation.evidence.attributionInput,
      observation.evidence.artifact,
      observation.output.units,
    ]) {
      assert.deepEqual(
        units.slice(321, 323).map((u) => [u.sourceStart, u.sourceEnd]),
        [
          [73.107, 73.127],
          [73.091, 73.314],
        ],
      )
    }
    assert.match(
      orderingText('test', observation),
      /alignmentOrdering: FAIL[\s\S]*Units 322 and 323/,
    )
  }
})

void test('enumerates all inversions including nonadjacent spans and every boundary without rounding', () => {
  const { ordering } = assess(fixture([0.9, 0.8, 0.7]))
  assert.deepEqual(
    ordering.pairs.map((p) => [p.earlier.unit, p.later.unit]),
    [
      [1, 2],
      [1, 3],
      [2, 3],
    ],
  )
  assert.deepEqual(
    ordering.pairs[1].boundaries.map((b) => b.afterWindow),
    [1, 2],
  )
  assert.equal(ordering.pairs[1].sharedContext, null)
  assert.equal(assess(fixture([1, 1 - Number.EPSILON, 2])).ordering.count, 1)
  for (const first of [0.9, 1])
    assert.equal(assess(fixture([first, 1, 2])).alignmentOrdering, 'NO_INVERSION_OBSERVED')
})

void test('partitions repeated normalized text sequentially with grouped and unaligned speech', () => {
  const e: AlignmentEvidence = fixture([0, 0.5, 2], ['é', 'é', '乙'])
  e.segments = [{ text: 'e\u0301 é', sourceStart: 0, sourceEnd: 2 }, e.segments[2]]
  e.worker = [{ ...e.worker[0], transcriptUnitIds: ['id-0', 'id-1'] }]
  e.unaligned = ['id-2']
  e.artifact = e.attributionInput = structuredClone(e.worker)
  const { ordering } = assess(e)
  assert.deepEqual(ordering.unalignedPositions, [3])
  assert.equal(ordering.units[0].last, 2)
  assert.equal(ordering.units[0].window, 1)
})

void test('invalid membership, projection, timing or partition blocks performance even alongside an inversion', () => {
  const cases: ((e: AlignmentEvidence) => void)[] = [
    (e) => (e.canonical[1].id = 'id-0'),
    (e) => (e.canonical[1].kind = 'punctuation'),
    (e) => (e.canonical[1].text = '乙'),
    (e) => e.segments.pop(),
    (e) => (e.segments[1].sourceStart = 0.99),
    (e) => e.unaligned.push('id-0'),
    (e) => e.unaligned.push('missing'),
    (e) => e.worker.pop(),
    (e) => (e.worker[2].transcriptUnitIds = []),
    (e) => (e.worker[2].transcriptUnitIds = ['unknown']),
    (e) => (e.worker[1].transcriptUnitIds = ['id-0']),
    (e) => e.worker.reverse(),
    (e) => (e.worker[0].transcriptUnitIds = ['id-0', 'id-1']),
    (e) => (e.worker[0].transcriptUnitIds = ['id-0', 'id-2']),
    (e) => (e.worker[2].sourceStart = -1),
    (e) => (e.worker[2].sourceEnd = 3.01),
    (e) => (e.worker[2].sourceEnd = NaN),
    (e) => (e.worker[2].sourceStart = Infinity),
    (e) => (e.worker[2].sourceEnd = e.worker[2].sourceStart),
    (e) => (e.worker[2].sourceEnd = 2),
    (e) => (e.segments = [{ text: '甲甲', sourceStart: 0, sourceEnd: 2 }, e.segments[2]]),
  ]
  for (const change of cases) {
    const e: AlignmentEvidence = fixture()
    change(e)
    e.attributionInput = e.artifact = structuredClone(e.worker)
    assert.throws(() => assess(e), Error, String(change))
  }
  for (const stage of ['artifact', 'attributionInput'] as const) {
    const e = fixture()
    e[stage].reverse()
    assert.throws(() => assess(e), /projection/)
    e[stage] = structuredClone(e.worker)
    e[stage][1].sourceStart = 0.9
    assert.throws(() => assess(e), /projection/)
  }
  for (const phase of ['recognition', 'diarization'])
    assert.throws(() => validateIntervals(phase, fixture().worker, 3), /interval 2/)
  const bad = assess(fixture())
  bad.ordering.pairs = []
  assert.throws(() => verifyAssessment(bad), /ordering evidence/)
})

void test('matches spans independently of IDs and records changes to boundaries, containment and membership', () => {
  const before = assess(fixture())
  const e = fixture([0.95, 0.75, 2])
  e.segments[1].sourceStart = 1.05
  for (const member of e.canonical) member.id += 'new'
  for (const list of [e.worker, e.artifact, e.attributionInput]) {
    list.forEach((u) => (u.transcriptUnitIds[0] += 'new'))
    list[1].sourceEnd = 1.4
  }
  const delta = compareOrdering(before, assess(e))
  assert.equal(delta.retained.length, 1)
  assert.ok(delta.retained[0].boundaryDeltas[0].startMs > 49)
  assert.equal(delta.retained[0].containmentDelta, 1)
  assert.ok(delta.maxDecreaseDeltaMs > 99)
  const changed = compareOrdering(before, assess(fixture(undefined, ['乙', '甲', '乙'])))
  assert.equal(changed.comparable, false)
  assert.equal(changed.unmatchedAfter.length, 3)
  assert.equal(changed.removed.length, 1)
  assert.equal(changed.added.length, 1)
})

void test('rolls up failures separately from measured statistics, including smoke and warm-ups', () => {
  const clean = assess(fixture([0, 1, 2])),
    failed = assess(fixture())
  const samples = plan.map((t) => ({
    ...t,
    mode: 'full' as const,
    observed: 'fixture',
    times: { recognition: 1, alignment: 2, diarization: 3, total: 7 },
    ...((t.name === 'cpu-1' && t.round === 0) || (t.name === 'cpu-2' && t.round > 0)
      ? failed
      : clean),
  }))
  const report = summarize(plan, samples, failed)
  assert.ok('ordering' in report && report.ordering)
  assert.equal(report.alignmentOrdering, 'FAIL')
  assert.equal(report.performanceValidity, 'VALID')
  assert.match(report.table, /Smoke \(excluded\).*alignmentOrdering: FAIL/)
  assert.match(report.table, /cpu-1 warm-up \(excluded\).*alignmentOrdering: FAIL/)
  const [one, two, four, , vk] = report.ordering.configurations
  assert.equal(one.alignmentOrdering, 'FAIL')
  assert.equal(one.stats.pairTotal, 0)
  assert.equal(two.stats.countMedian, 1)
  assert.equal(two.vsCpu4.pairTotal, 3)
  assert.equal(four.alignmentOrdering, 'NO_INVERSION_OBSERVED')
  assert.equal(vk.alignmentOrdering, 'FAIL')
  assert.equal(vk.stats.affectedTrials, 0)
  assert.equal(report.ordering.trials.length, 20)
  assert.equal(report.ordering.trials[0].vsControl.added.length, 1)
  const changed = structuredClone(samples)
  changed[0].ordering.pairs.pop()
  assert.throws(() => summarize(plan, changed), /ordering evidence/)
})
