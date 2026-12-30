import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { _electron } from 'playwright'

// Exercise the built application without the Docker harness's Unix process and audio tools.
const runId = randomUUID()
const directory = resolve('.harness-runs', runId)
await mkdir(directory, { recursive: true })

async function launch(generation, check) {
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
    await check(page)
    console.log(`Launch ${generation}: visible export button “导出”`)
  } catch (error) {
    throw new Error(`Windows Settings check failed on launch ${generation}`, { cause: error })
  } finally {
    await app.close()
  }
}

try {
  await launch(1, async (page) => {
    await page.getByRole('button', { name: 'Set up later', exact: true }).click()
    await page.locator('button[aria-label="Settings"]').click()
    await page.locator('dialog select').selectOption('zh-CN')
    await page.locator('dialog button[aria-label="关闭"]').click()
    await page.getByRole('button', { name: '导出', exact: true }).waitFor()
  })
  await launch(2, async (page) => {
    await page.getByRole('button', { name: '导出', exact: true }).waitFor()
  })
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 5 })
}
