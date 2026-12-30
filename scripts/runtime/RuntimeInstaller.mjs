import { cp, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

import { checkRuntime } from './CheckRuntime.mjs'
import { validateRuntimeDirectory } from './RuntimeVerifier.mjs'

async function requireReadyRuntime(root) {
  const result = await checkRuntime(root)
  if (result.status !== 'ready') {
    throw new Error(`Runtime readiness probe failed (${result.status}): ${result.message}`)
  }
  return result.manifest
}

export async function installRuntimeGeneration({ bundleRoot, destinationRoot }) {
  await validateRuntimeDirectory(bundleRoot)

  const parent = dirname(destinationRoot)
  const previousRoot = join(parent, `.${basename(destinationRoot)}.previous-${randomUUID()}`)
  await mkdir(parent, { recursive: true })
  // Nested release staging must leave room for deep Python imports on Windows.
  const stagingRoot = await mkdtemp(join(parent, '.staging-'))

  let movedPrevious = false
  let selectedNew = false
  let manifest
  try {
    await cp(bundleRoot, stagingRoot, {
      recursive: true,
      force: false,
      verbatimSymlinks: true,
    })
    // checkRuntime verifies the entire staging inventory before launching any probe.
    await requireReadyRuntime(stagingRoot)
    try {
      await rename(destinationRoot, previousRoot)
      movedPrevious = true
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    await rename(stagingRoot, destinationRoot)
    selectedNew = true
    manifest = await requireReadyRuntime(destinationRoot)
  } catch (error) {
    try {
      if (selectedNew) await rename(destinationRoot, stagingRoot)
      if (movedPrevious) await rename(previousRoot, destinationRoot)
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Runtime installation failed and rollback failed',
      )
    }
    await rm(stagingRoot, { recursive: true, force: true, maxRetries: 3 })
    throw error
  }
  // Windows may still hold a DLL open. Never roll back to a partially deleted tree.
  if (movedPrevious) {
    await rm(previousRoot, { recursive: true, maxRetries: 3 }).catch((error) => {
      process.emitWarning(`Installed runtime; could not remove ${previousRoot}: ${error.message}`)
    })
  }
  return manifest
}
