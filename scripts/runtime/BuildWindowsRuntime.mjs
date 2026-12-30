import { createHash } from 'node:crypto'
import { cp, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { buildWindowsAudio } from './BuildWindowsAudio.mjs'
import { buildWindowsWhisper } from './BuildWindowsWhisper.mjs'
import { buildWindowsWorker } from './BuildWindowsWorker.mjs'
import { readRuntimeLock, verifyPythonDependencyInputs } from './RuntimeLock.mjs'
import { validateRuntimeManifest } from './RuntimeManifest.mjs'

export function windowsManifest(lock, files, pyav) {
  const inventory = new Set(files.map(({ path }) => path))
  if (files.some(({ path }) => /^sdk\//i.test(path)))
    throw new Error('Build-only audio SDK in runtime')
  const executables = {
    ffmpeg: 'bin/ffmpeg.exe',
    ffprobe: 'bin/ffprobe.exe',
    'whisper-cli': 'whisper/cpu/whisper-cli.exe',
    'whisper-vulkan': 'whisper/vulkan/whisper-cli.exe',
    python: 'python/python.exe',
  }
  for (const path of [
    ...Object.values(executables),
    'inputs.json',
    'inventory.json',
    'build.sh',
    'build_pyav.py',
    'worker-inputs.json',
    'whisper/inputs.json',
    'whisper/LICENSE',
    'models.json',
    'python/LICENSE.txt',
    'FFmpeg-COPYING.txt',
    'LAME-COPYING.txt',
    'nltk_data/tokenizers/punkt_tab/README',
  ]) {
    if (!inventory.has(path)) throw new Error(`Missing Windows component file: ${path}`)
  }
  const { ffmpeg, lame, whisperCpp, pythonDistribution } = lock.sources
  // The worker resolves the Windows sdist from uv.lock; the shared PyAV pin targets Darwin.
  if (files.find(({ path }) => path === 'build_pyav.py').sha256 !== pyav?.recipeSha256)
    throw new Error('Windows PyAV recipe hash mismatch')
  const sources = {
    ffmpeg,
    lame,
    whisperCpp,
    pythonDistribution,
    pyav,
    punktTab: lock.data.punktTab,
  }
  const digest = createHash('sha256').update(JSON.stringify(files)).digest('hex')
  return validateRuntimeManifest({
    schemaVersion: 1,
    runtimeId: `redencut-win32-x64-${digest.slice(0, 16)}`,
    platform: 'win32',
    arch: 'x64',
    executables,
    components: Object.entries(sources).map(([name, source]) => ({
      name,
      version: source.version,
      license: source.license,
      sourceUrl: source.url,
      sourceSha256: source.sha256,
    })),
    files,
  })
}

// Each component owns fixed paths under its project root. Use a short, private
// workspace so standalone outputs cannot be overwritten or silently rehashed.
export async function buildWindowsRuntime({
  projectRoot,
  workDirectory,
  bundleDirectory,
  onProgress,
  bootstrapUv,
  listFiles,
}) {
  const runtime = join(projectRoot, '.runtime')
  const bundle = resolve(bundleDirectory ?? join(runtime, 'build', 'win32-x64-bundle'))
  const parent = resolve(workDirectory ?? runtime)
  if (
    await lstat(bundle).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
  )
    throw new Error(
      `Windows bundle already exists: ${bundle}. Install with setup:runtime -- --bundle or choose a fresh --bundle-dir.`,
    )
  const lock = await readRuntimeLock()
  await verifyPythonDependencyInputs(lock, join(projectRoot, 'speech-worker'))
  await mkdir(parent, { recursive: true })
  await mkdir(dirname(bundle), { recursive: true })
  const work = await mkdtemp(join(parent, 'w-'))
  try {
    for (const entry of ['models.json', 'pyproject.toml', 'uv.lock', 'src']) {
      await cp(join(projectRoot, 'speech-worker', entry), join(work, 'speech-worker', entry), {
        recursive: true,
      })
    }
    onProgress({ label: 'Building Windows audio tools' })
    await buildWindowsAudio(work)
    onProgress({ label: 'Building Windows CPU and Vulkan recognition' })
    const whisper = await buildWindowsWhisper(work)
    onProgress({ label: 'Building Windows CPU speech worker' })
    const output = await buildWindowsWorker(work, bootstrapUv)
    await rename(whisper, join(output, 'whisper'))
    onProgress({ label: 'Inventorying Windows runtime' })
    const { pyav } = JSON.parse(await readFile(join(output, 'worker-inputs.json'), 'utf8'))
    const manifest = windowsManifest(lock, await listFiles(output), pyav)
    await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
    await rename(output, bundle)
    return bundle
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 3 })
  }
}
