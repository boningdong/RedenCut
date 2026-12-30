import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { inspectAlignment } from './AlignmentOrdering'
import type { AlignmentEvidence, Ordering } from './AlignmentOrdering'
import { SpeechAnalysisCoordinator } from '../../src/main/speech/SpeechAnalysisCoordinator'
import type { SpeechWorkerClient } from '../../src/main/speech/SpeechWorkerClient'
import type { AudioSourceFingerprint } from '../../src/shared/source.types'
import type { SpeechWorkerRequest, SpeechWorkerResult } from '../../src/shared/speechWorker.types'
import type { TranscriptionResult } from '../../src/shared/transcriber.types'
import { validateIntervals } from './SpeechMatrix'
import type { FullSettings, Sample, Times, Trial } from './SpeechMatrix'

type Recognize = () => Promise<{ observed: string; result: TranscriptionResult }>

function transcript(result: TranscriptionResult, duration: number) {
  const segments = result.evidence.map(({ text, sourceStart, sourceEnd }) => ({
    text,
    sourceStart: sourceStart ?? NaN,
    sourceEnd: sourceEnd ?? NaN,
  }))
  validateIntervals('recognition', segments, duration)
  return { text: result.text, segments }
}

export async function measureRecognition(
  trial: Trial,
  duration: number,
  recognize: Recognize,
  now = () => performance.now(),
) {
  const start = now()
  const { observed, result } = await recognize()
  const recognition = now() - start
  const sample = {
    ...trial,
    mode: 'recognition',
    observed,
    times: { recognition },
    output: transcript(result, duration),
  } satisfies Sample
  return { sample, result }
}

type Stage = <T>(key: keyof Times, run: () => Promise<T>) => Promise<T>
export type AlignmentTrace = { evidence?: AlignmentEvidence; ordering?: Ordering }

export function workerPhase(request: SpeechWorkerRequest) {
  if (!request.phase || request.config.device !== 'cpu')
    throw new Error('Expected separate CPU phases')
  return request.phase
}

async function analyze(
  config: FullSettings,
  fingerprint: AudioSourceFingerprint,
  duration: number,
  recognize: Recognize,
  worker: Pick<SpeechWorkerClient, 'run'>,
  requests: SpeechWorkerRequest[],
  stage: Stage,
  trace?: AlignmentTrace,
) {
  const alignmentModel = `alignment-${config.language}`
  const diarizationModel = 'diarization-default'
  const input = {
    audioPath: config.audio,
    audioSource: { id: randomUUID(), fingerprint },
    jobId: randomUUID(),
    language: config.language,
    transcriptionModel: config.model,
    alignmentModel,
    diarizationModel,
    modelPaths: { [alignmentModel]: config.alignment, [diarizationModel]: config.diarization },
  }
  let recognition: Awaited<ReturnType<Recognize>> | undefined
  let alignmentRequest: SpeechWorkerRequest | undefined
  let workerAlignment: SpeechWorkerResult['alignment']
  const coordinator = new SpeechAnalysisCoordinator(
    {
      async transcribe() {
        recognition = await stage('recognition', recognize)
        if (config.language === 'zh' && !/\p{Script=Han}/u.test(recognition.result.text))
          throw new Error('Missing Mandarin transcript')
        return recognition.result
      },
    },
    {
      async run(request, signal) {
        const phase = workerPhase(request)
        requests.push(request)
        const result = await stage(phase, () => worker.run(request, signal))
        if (result.phase !== phase) throw new Error(`Wrong worker phase: ${result.phase}`)
        if (phase === 'alignment') {
          alignmentRequest = request
          workerAlignment = result.alignment
        }
        return result
      },
    },
    randomUUID,
  )
  const signal = new AbortController().signal
  const { aligned, complete } = await stage('total', async () => {
    const aligned = await coordinator.transcribeAndAlign(input, signal)
    const complete = await coordinator.identifySpeakers(input, aligned, signal)
    return { aligned, complete }
  })
  if (
    !recognition ||
    complete.schemaVersion !== 2 ||
    complete.diarizationStatus !== 'completed' ||
    !complete.diarization
  )
    throw new Error('Incomplete speech analysis')
  if (
    !workerAlignment ||
    !alignmentRequest?.alignmentSegments ||
    !isDeepStrictEqual(alignmentRequest.transcriptUnits, complete.transcript.units)
  )
    throw new Error('Missing alignment result or divergent canonical transcript')
  const recognized = transcript(recognition.result, duration)
  const evidence: AlignmentEvidence = {
    duration,
    canonical: complete.transcript.units,
    segments: alignmentRequest.alignmentSegments.map(({ text, sourceStart, sourceEnd }) => ({
      text,
      sourceStart: sourceStart ?? NaN,
      sourceEnd: sourceEnd ?? NaN,
    })),
    worker: workerAlignment.units,
    unaligned: workerAlignment.unalignedTranscriptUnitIds,
    attributionInput: aligned.alignment.acousticEditUnits,
    artifact: complete.alignment.acousticEditUnits,
  }
  if (trace) trace.evidence = evidence
  const ordering = inspectAlignment(evidence, recognized)
  if (trace) trace.ordering = ordering
  const words = new Map<string, string>(
    complete.transcript.units.map((unit) => [unit.id, unit.text]),
  )
  const units = complete.alignment.acousticEditUnits.map(
    ({ sourceStart, sourceEnd, granularity, transcriptUnitIds }) => ({
      sourceStart,
      sourceEnd,
      granularity,
      text: transcriptUnitIds.map((id) => words.get(id)).join(' '),
    }),
  )
  const turns = complete.diarization.turns.map(({ speakerId, sourceStart, sourceEnd }) => ({
    speakerLabel: speakerId,
    sourceStart,
    sourceEnd,
  }))
  validateIntervals('diarization', turns, duration)
  const attribution = complete.speakerAttribution.attributions
  if (
    complete.speakers.length < 2 ||
    attribution.length !== units.length ||
    attribution.some(
      (a, i) => a.acousticEditUnitId !== complete.alignment.acousticEditUnits[i].id,
    ) ||
    !attribution.some((a) => a.speakerId)
  )
    throw new Error('Incomplete multi-speaker attribution')
  const alignment = complete.alignment.provenance
  const diarization = complete.diarization.provenance
  if (
    alignment.engineId !== 'whisperx' ||
    !alignment.modelVersion ||
    diarization.engineId !== 'pyannote.audio' ||
    !diarization.modelVersion
  )
    throw new Error('Invalid worker provenance')
  const granularities: Record<string, number> = {}
  for (const unit of units)
    granularities[unit.granularity] = (granularities[unit.granularity] ?? 0) + 1
  return {
    observed: recognition.observed,
    output: { ...recognized, units, turns },
    evidence,
    ordering,
    performanceValidity: 'VALID' as const,
    alignmentOrdering: ordering.alignmentOrdering,
    analysis: {
      alignment,
      diarization,
      granularities,
      speakers: complete.speakers.length,
      attribution: {
        provenance: complete.speakerAttribution.provenance,
        completed: attribution.length,
        assigned: attribution.filter((a) => a.speakerId).length,
      },
    },
  }
}

export async function smoke(
  config: FullSettings,
  fingerprint: AudioSourceFingerprint,
  duration: number,
  recognize: Recognize,
  worker: Pick<SpeechWorkerClient, 'run'>,
  requests: SpeechWorkerRequest[],
  trace?: AlignmentTrace,
) {
  const result = await analyze(
    config,
    fingerprint,
    duration,
    recognize,
    worker,
    requests,
    (_key, run) => run(),
    trace,
  )
  return { action: 'smoke', mode: 'full', status: 'passed', ...result }
}

export async function measureTrial(
  config: FullSettings,
  trial: Trial,
  fingerprint: AudioSourceFingerprint,
  duration: number,
  recognize: Recognize,
  worker: Pick<SpeechWorkerClient, 'run'>,
  requests: SpeechWorkerRequest[],
  now = () => performance.now(),
  trace?: AlignmentTrace,
) {
  const times: Times = { recognition: 0, alignment: 0, diarization: 0, total: 0 }
  const result = await analyze(
    config,
    fingerprint,
    duration,
    recognize,
    worker,
    requests,
    async (key, run) => {
      const start = now()
      const value = await run()
      times[key] = now() - start
      return value
    },
    trace,
  )
  return { ...trial, mode: 'full', ...result, times } satisfies Sample & typeof result
}
