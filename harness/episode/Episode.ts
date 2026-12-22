import { resolve } from 'node:path'
import { generateEpisode } from './EpisodeFixture'
import { runEpisode } from './EpisodeRun'
import { compare, readSummary } from './EpisodeReport'

async function main([action, destination, ...extra]: string[]) {
  if (action === 'run' && destination && extra.length === 2)
    return runEpisode(destination, extra[0], extra[1])
  if (action === 'compare' && destination && extra.length === 1) {
    const result = compare(readSummary(destination), readSummary(extra[0]))
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    return
  }
  if (action !== 'generate' || !destination || extra.length) {
    throw new Error(
      'Usage: npm run profile:episode -- generate NEW_DIRECTORY | run FIXTURE OUTPUT ordinary|equivalent|native | compare BASE.json CANDIDATE.json',
    )
  }
  const manifest = await generateEpisode(resolve(destination))
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`)
}

void main(process.argv.slice(2)).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
