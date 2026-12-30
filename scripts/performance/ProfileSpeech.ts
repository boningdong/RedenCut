import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Settings, schedule, summarize } from './SpeechMatrix'
import type { Sample } from './SpeechMatrix'
import { measureTrial } from './SpeechTrial'
import { recognize } from './WhisperBenchmark'
import { identities, prepare } from './WindowsSpeechRuntime'
import type { SpeechWorkerRequest } from '../../src/shared/speechWorker.types'

async function run([action, path, ...extra]: string[]) {
  if (action !== 'run' || !path || extra.length)
    throw new Error('Usage: npm run profile:speech -- run settings.json')
  const config = Settings.parse(JSON.parse(await readFile(path, 'utf8')))
  await mkdir(config.output)
  const save = (name: string, data: unknown) =>
    writeFile(join(config.output, `${name}.json`), JSON.stringify(data, null, 2))
  const plan = schedule(config)
  const samples: Sample[] = []
  try {
    const hashes = await identities(config)
    const { env, worker, metadata } = await prepare(config)
    await save('inputs', { config, hashes, metadata, plan })
    for (const trial of plan) {
      const id = `${trial.round}-${trial.name}`
      const record = {}
      const requests: SpeechWorkerRequest[] = []
      try {
        const sample = await measureTrial(
          config,
          trial,
          hashes.fingerprint,
          metadata.duration,
          () => recognize(config, trial, join(config.output, id), metadata.duration, env, record),
          worker,
          requests,
        )
        samples.push(sample)
        await save(`${id}-sample`, sample)
      } finally {
        await save(`${id}-diagnostics`, { trial, record, requests })
      }
    }
    if (JSON.stringify(hashes) !== JSON.stringify(await identities(config)))
      throw new Error('Inputs changed during benchmark')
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
