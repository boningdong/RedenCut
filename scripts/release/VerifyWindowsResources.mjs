import { readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { checkRuntime } from '../runtime/CheckRuntime.mjs'
import { punktEntries } from '../runtime/NltkData.mjs'
import { sha256File } from '../runtime/RuntimeIntegrity.mjs'

async function compareFile(source, destination) {
  if ((await sha256File(source)) !== (await sha256File(destination)))
    throw new Error(`Packaged resource differs from staging: ${destination}`)
}

async function compareDirectory(source, destination) {
  const entries = await readdir(source, { withFileTypes: true })
  if ((await readdir(destination)).length !== entries.length)
    throw new Error(`Unexpected packaged resource inventory: ${destination}`)
  for (const entry of entries) {
    const compare = entry.isDirectory() ? compareDirectory : compareFile
    await compare(join(source, entry.name), join(destination, entry.name))
  }
}

export async function verifyWindowsResources(staged, packaged, samples, probe = checkRuntime) {
  const runtime = join(packaged, 'runtime')
  await compareFile(join(staged, 'runtime/manifest.json'), join(runtime, 'manifest.json'))
  const result = await probe(runtime)
  if (result.status !== 'ready')
    throw new Error(`Packaged runtime failed (${result.status}): ${result.message}`)
  const { executables, files } = result.manifest
  if (!executables.python || !executables['whisper-cli'])
    throw new Error('Packaged runtime lacks speech executables')
  // The probe checks recorded hashes; also reject unrecorded files from developer caches.
  const expected = new Set(['manifest.json', ...files.map(({ path }) => path)])
  for (const path of punktEntries)
    if (!expected.has(`nltk_data/tokenizers/${path}`)) throw new Error(`Missing ${path}`)
  for (const entry of await readdir(runtime, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    const path = relative(runtime, join(entry.parentPath, entry.name)).replaceAll('\\', '/')
    if (!entry.isFile() || !expected.delete(path))
      throw new Error(`Unexpected runtime file: ${path}`)
  }
  if (expected.size) throw new Error(`Missing runtime file: ${expected.values().next().value}`)

  for (const entry of await readdir(staged, { withFileTypes: true })) {
    if (entry.name === 'runtime') continue
    const compare = entry.isDirectory() ? compareDirectory : compareFile
    await compare(join(staged, entry.name), join(packaged, entry.name))
  }
  const tracks = (await readdir(samples)).filter((name) => name.endsWith('.flac'))
  if (!tracks.length) throw new Error('Missing starter samples')
  for (const track of tracks)
    await compareFile(join(samples, track), join(packaged, 'samples', track))
}
