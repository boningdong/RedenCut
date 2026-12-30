import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { _electron } from 'playwright'

// Exercise the built application without the Docker harness's Unix process and audio tools.
export async function withWindowsEditor(scenario) {
  const runId = randomUUID()
  const directory = resolve('.harness-runs', runId)
  await mkdir(directory, { recursive: true })
  try {
    await scenario((generation, check) => launch(runId, directory, generation, check), directory)
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  }
}

async function launch(runId, directory, generation, check) {
  const app = await _electron.launch({
    args: ['.', '--lang=en-US', `--redencut-harness-run-id=${runId}`],
    env: {
      ...process.env,
      REDENCUT_HARNESS_RUN_DIRECTORY: directory,
      REDENCUT_HARNESS_RUN_ID: runId,
      REDENCUT_HARNESS_GENERATION: String(generation),
    },
  })
  try {
    const page = await app.firstWindow({ timeout: 30_000 })
    page.setDefaultTimeout(15_000)
    console.log(`Launch ${generation}: Electron PID ${app.process().pid}`)
    await check(page)
  } catch (error) {
    // A failed edit can leave an unsaved project that blocks normal shutdown.
    await app.evaluate(({ app }) => app.exit(1)).catch(() => {})
    throw new Error(`Windows editor check failed on launch ${generation}`, { cause: error })
  } finally {
    await app.close()
  }
}
