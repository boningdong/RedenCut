import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { orderingText, verifyAssessment } from './OrderingReport'
import { Settings, schedule, summarize } from './SpeechMatrix'
import type { Sample } from './SpeechMatrix'
import { measureRecognition, measureTrial, smoke } from './SpeechTrial'
import type { AlignmentTrace } from './SpeechTrial'
import { recognize } from './WhisperBenchmark'
import { identities, prepare } from './WindowsSpeechRuntime'
import type { SpeechWorkerRequest } from '../../src/shared/speechWorker.types'

type Smoke = Awaited<ReturnType<typeof smoke>>

async function loadSmoke(directory: string, config: Settings, hashes: unknown): Promise<Smoke> {
  const inputs = JSON.parse(await readFile(join(directory, 'inputs.json'), 'utf8'))
  const result = JSON.parse(await readFile(join(directory, 'smoke-result.json'), 'utf8'))
  if (
    inputs.action !== 'smoke' ||
    inputs.config.output === config.output ||
    !isDeepStrictEqual({ ...inputs.config, output: config.output }, config) ||
    !isDeepStrictEqual(inputs.hashes, hashes) ||
    result.action !== 'smoke' ||
    result.status !== 'passed' ||
    result.mode !== 'full' ||
    'times' in result
  )
    throw new Error('Invalid or mismatched smoke evidence')
  verifyAssessment(result)
  return result
}

async function run([action, path, smokeDirectory, ...extra]: string[]) {
  if ((action !== 'run' && action !== 'smoke') || !path || extra.length)
    throw new Error('Usage: npm run profile:speech -- <smoke|run> settings.json [smoke-output]')
  const config = Settings.parse(JSON.parse(await readFile(path, 'utf8')))
  if (smokeDirectory && (config.mode !== 'full' || action !== 'run'))
    throw new Error('Only a full run accepts prior smoke evidence')
  if (
    action === 'smoke' &&
    (config.mode !== 'full' || config.language !== 'zh' || config.device !== 0)
  )
    throw new Error('Smoke requires full mode, Mandarin (zh) and device 0')
  await mkdir(config.output)
  const save = (name: string, data: unknown) =>
    writeFile(join(config.output, `${name}.json`), JSON.stringify(data, null, 2))
  const plan =
    action === 'smoke' ? [{ name: 'smoke', threads: 4, device: 0, round: -1 }] : schedule(config)
  const samples: Sample[] = []
  let smokeResult: Smoke | undefined
  let trace: AlignmentTrace = {}
  try {
    const hashes = await identities(config)
    if (smokeDirectory) smokeResult = await loadSmoke(smokeDirectory, config, hashes)
    const { env, worker, metadata } = await prepare(config)
    await save('inputs', { action, config, hashes, metadata, plan, smokeDirectory })
    for (const trial of plan) {
      trace = {}
      const id = action === 'smoke' ? 'smoke' : `${trial.round}-${trial.name}`
      const record: Record<string, unknown> = {}
      const requests: SpeechWorkerRequest[] = []
      try {
        const runRecognition = () =>
          recognize(config, trial, join(config.output, id), metadata.duration, env, record)
        let sample: Sample
        if (config.mode === 'recognition') {
          sample = (await measureRecognition(trial, metadata.duration, runRecognition)).sample
        } else {
          if (!worker) throw new Error('Full analysis requires a speech worker')
          if (action === 'smoke') {
            smokeResult = await smoke(
              config,
              hashes.fingerprint,
              metadata.duration,
              runRecognition,
              worker,
              requests,
              trace,
            )
            continue
          }
          sample = await measureTrial(
            config,
            trial,
            hashes.fingerprint,
            metadata.duration,
            runRecognition,
            worker,
            requests,
            undefined,
            trace,
          )
        }
        samples.push(sample)
        await save(`${id}-sample`, sample)
      } finally {
        if (action === 'smoke' && typeof record.stderr === 'string')
          record.stderr = record.stderr.replace(/^whisper_print_timings:.*$/gm, '')
        await save(`${id}-diagnostics`, {
          mode: config.mode,
          trial,
          record,
          ...(config.mode === 'full' ? { requests } : {}),
        })
      }
    }
    if (JSON.stringify(hashes) !== JSON.stringify(await identities(config)))
      throw new Error('Inputs changed during benchmark')
    if (action === 'smoke') {
      if (!smokeResult) throw new Error('Incomplete smoke')
      verifyAssessment(smokeResult)
      const text = orderingText('Smoke', smokeResult)
      await writeFile(join(config.output, 'smoke-ordering.txt'), text)
      await save('smoke-result', smokeResult)
      process.stdout.write(
        `${text}\n${smokeResult.observed}, ${smokeResult.output.units.length} units, ${smokeResult.output.turns.length} turns, ${smokeResult.analysis.speakers} speakers\n`,
      )
      return
    }
    const report = summarize(plan, samples, smokeResult)
    await writeFile(join(config.output, 'summary.txt'), report.table)
    await save('results', { ...report, samples })
    process.stdout.write(`${report.table}\n`)
  } catch (error) {
    const failed =
      trace.ordering?.alignmentOrdering === 'FAIL' ||
      smokeResult?.alignmentOrdering === 'FAIL' ||
      samples.some((s) => s.mode === 'full' && s.alignmentOrdering === 'FAIL')
    await save('failure', {
      error: String(error),
      completed: samples.length,
      ...(config.mode === 'full'
        ? {
            performanceValidity: 'INVALID',
            alignmentOrdering: failed ? 'FAIL' : 'INCOMPLETE',
            partialOrdering: trace.ordering,
          }
        : {}),
    })
    if (trace.evidence) await save('partial-alignment', trace.evidence)
    throw error
  }
}

run(process.argv.slice(2)).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
