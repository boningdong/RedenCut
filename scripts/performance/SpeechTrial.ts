import { randomUUID } from 'node:crypto'
import { SpeechAnalysisCoordinator } from '../../src/main/speech/SpeechAnalysisCoordinator'
import type { SpeechWorkerClient } from '../../src/main/speech/SpeechWorkerClient'
import type { AudioSourceFingerprint } from '../../src/shared/source.types'
import type { SpeechWorkerRequest } from '../../src/shared/speechWorker.types'
import type { TranscriptionResult } from '../../src/shared/transcriber.types'
import { validateIntervals } from './SpeechMatrix'
import type { Settings, Sample, Trial } from './SpeechMatrix'

export async function measureTrial(
  config: Settings,
  trial: Trial,
  fingerprint: AudioSourceFingerprint,
  duration: number,
  recognize: () => Promise<{ observed: string; result: TranscriptionResult }>,
  worker: Pick<SpeechWorkerClient, 'run'>,
  requests: SpeechWorkerRequest[],
  now = () => performance.now(),
): Promise<Sample> {
  const times = { recognition: 0, alignment: 0, diarization: 0, total: 0 }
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
  let recognition: Awaited<ReturnType<typeof recognize>> | undefined
  const coordinator = new SpeechAnalysisCoordinator(
    {
      async transcribe() {
        const start = now()
        recognition = await recognize()
        times.recognition = now() - start
        return recognition.result
      },
    },
    {
      async run(request, signal) {
        const { phase } = request
        if (!phase || request.config.device !== 'cpu')
          throw new Error('Expected separate CPU phases')
        requests.push(request)
        const start = now()
        const result = await worker.run(request, signal)
        times[phase] = now() - start
        if (result.phase && result.phase !== phase)
          throw new Error(`Wrong worker phase: ${result.phase}`)
        return result
      },
    },
    randomUUID,
  )
  const signal = new AbortController().signal
  const start = now()
  const aligned = await coordinator.transcribeAndAlign(input, signal)
  const complete = await coordinator.identifySpeakers(input, aligned, signal)
  times.total = now() - start
  if (
    !recognition ||
    complete.schemaVersion !== 2 ||
    complete.diarizationStatus !== 'completed' ||
    !complete.diarization
  )
    throw new Error('Incomplete speech analysis')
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
  validateIntervals('alignment', units, duration)
  validateIntervals('diarization', turns, duration)
  const segments = recognition.result.evidence.map(({ text, sourceStart, sourceEnd }) => ({
    text,
    sourceStart: sourceStart ?? NaN,
    sourceEnd: sourceEnd ?? NaN,
  }))
  validateIntervals('recognition', segments, duration)
  return {
    ...trial,
    times,
    observed: recognition.observed,
    output: { text: recognition.result.text, segments, units, turns },
  }
}
