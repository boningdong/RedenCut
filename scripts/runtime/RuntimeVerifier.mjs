import { access, constants, readFile, readdir } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

import { sha256File } from './RuntimeIntegrity.mjs'
import { validateRuntimeManifest } from './RuntimeManifest.mjs'
import { assertNoSymlinkEscape, resolveRuntimePath } from './RuntimePaths.mjs'

async function readManifest(root) {
  let serialized
  try {
    serialized = await readFile(join(root, 'manifest.json'), 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT')
      throw new Error(`Missing runtime manifest: ${join(root, 'manifest.json')}`)
    throw error
  }
  try {
    return validateRuntimeManifest(JSON.parse(serialized))
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new Error(`Invalid runtime manifest JSON: ${error.message}`)
    throw error
  }
}

// An unrecorded DLL or Python startup file can change what a verified executable loads.
async function verifyWindowsInventory(root, filesByPath) {
  const pending = new Set(['manifest.json', ...filesByPath.keys()])
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    const path = relative(root, join(entry.parentPath, entry.name)).split(sep).join('/')
    if (!entry.isFile() || !pending.delete(path))
      throw new Error(`Unexpected runtime file: ${path}`)
  }
  if (pending.size) throw new Error(`Missing runtime file: ${pending.values().next().value}`)
}

export async function validateRuntimeDirectory(root) {
  const manifest = await readManifest(root)
  // CI stages an audio-only manifest for component lookup. Managed installation
  // and readiness both pass here and must also have CPU recognition and Python.
  if (manifest.platform === 'win32') {
    const missing = ['python', 'whisper-cli'].filter((name) => !manifest.executables[name])
    if (missing.length)
      throw new Error(
        `Incomplete Windows runtime; missing required executables: ${missing.join(', ')}`,
      )
  }
  const filesByPath = new Map(manifest.files.map((file) => [file.path, file]))

  for (const [name, runtimeRelativePath] of Object.entries(manifest.executables)) {
    if (!filesByPath.has(runtimeRelativePath)) {
      throw new Error(`Missing ${name} file record for ${runtimeRelativePath}`)
    }
    const executablePath = resolveRuntimePath(root, runtimeRelativePath)
    try {
      await access(executablePath, constants.F_OK)
      await assertNoSymlinkEscape(root, runtimeRelativePath)
    } catch (error) {
      if (error?.code === 'ENOENT')
        throw new Error(`Missing runtime executable: ${runtimeRelativePath}`)
      throw error
    }
  }

  if (manifest.platform === 'win32') await verifyWindowsInventory(root, filesByPath)

  for (const file of manifest.files) {
    let absolutePath
    try {
      absolutePath = await assertNoSymlinkEscape(root, file.path)
    } catch (error) {
      if (error?.code === 'ENOENT') throw new Error(`Missing runtime file: ${file.path}`)
      throw error
    }
    const actualSha256 = await sha256File(absolutePath)
    if (actualSha256 !== file.sha256) {
      throw new Error(
        `Runtime integrity failure for ${file.path}: expected ${file.sha256}, received ${actualSha256}`,
      )
    }
  }
  return manifest
}
