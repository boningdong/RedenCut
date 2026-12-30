import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Settings, schedule, summarize } from './SpeechMatrix'
import type { Sample } from './SpeechMatrix'
import { measureRecognition, measureTrial, smoke } from './SpeechTrial'
import { recognize } from './WhisperBenchmark'
import { identities, prepare } from './WindowsSpeechRuntime'
import type { SpeechWorkerRequest } from '../../src/shared/speechWorker.types'

async function run([action, path, ...extra]: string[]) {
  if ((action !== 'run' && action !== 'smoke') || !path || extra.length)
    throw new Error('Usage: npm run profile:speech -- <smoke|run> settings.json')
  const config = Settings.parse(JSON.parse(await readFile(path, 'utf8')))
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
  let smokeResult: Awaited<ReturnType<typeof smoke>> | undefined
  try {
    const hashes = await identities(config)
    const { env, worker, metadata } = await prepare(config)
    await save('inputs', { action, config, hashes, metadata, plan })
    for (const trial of plan) {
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
      await save('smoke-result', smokeResult)
      process.stdout.write(
        `Smoke passed: ${smokeResult.observed}, ${smokeResult.output.units.length} units, ${smokeResult.output.turns.length} turns, ${smokeResult.analysis.speakers} speakers\n`,
      )
      return
    }
    const report = summarize(plan, samples)
    await writeFile(join(config.output, 'summary.txt'), report.table)
    await save('results', { ...report, samples })
    process.stdout.write(`${report.table}\n`)
  } catch (error) {
    await save('failure', { error: String(error), completed: samples.length })
    throw error
  }
}

run(process.argv.slice(2)).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
