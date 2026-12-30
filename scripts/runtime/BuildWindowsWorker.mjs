import { execFileSync } from 'node:child_process'
import { access, copyFile, cp, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readRuntimeLock, verifyPythonDependencyInputs } from './RuntimeLock.mjs'
import { validateWindowsInputs, downloadWindowsInputs } from './WindowsBuildInputs.mjs'
import { stageNltkData } from './NltkData.mjs'

export function workerInputs(lock) {
  return validateWindowsInputs('worker', {
    pythonDistribution: lock.sources.pythonDistribution,
    punktTab: lock.data.punktTab,
    uv: lock.buildTools.uv,
  })
}

export function workerBuildEnvironment(root, python, SystemRoot = process.env.SystemRoot) {
  return {
    SystemRoot,
    PATH: join(SystemRoot, 'System32'),
    TEMP: root,
    TMP: root,
    USERPROFILE: root,
    APPDATA: root,
    LOCALAPPDATA: root,
    UV_NO_CONFIG: '1',
    UV_NO_PYTHON_DOWNLOADS: '1',
    UV_PYTHON: python,
    // Do not reuse unpacked wheels: uv trusts the contents of an existing package cache.
    UV_CACHE_DIR: join(root, 'uv'),
    UV_LINK_MODE: 'copy',
    UV_CONCURRENT_INSTALLS: '2',
    UV_CONCURRENT_DOWNLOADS: '3',
    PYTHONNOUSERSITE: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONUTF8: '1',
  }
}

async function installWorker(root, worker, uv) {
  const python = join(root, 'python', 'python.exe')
  const packages = join(root, 'python', 'Lib', 'site-packages')
  const env = workerBuildEnvironment(dirname(root), python)
  // pylock retains exact CPU wheel URLs even when uv ignores external index configuration.
  const requirements = join(dirname(root), 'pylock.toml')
  execFileSync(
    uv,
    [
      'export',
      '--frozen',
      '--no-dev',
      '--no-emit-project',
      '--format',
      'pylock.toml',
      '--output-file',
      requirements,
    ],
    {
      env,
      cwd: worker,
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  )
  // The pinned standalone interpreter supplies setuptools for the pure-Python ANTLR sdist.
  execFileSync(
    uv,
    [
      'pip',
      'install',
      '--python',
      python,
      '--requirements',
      requirements,
      '--require-hashes',
      '--no-build-isolation',
    ],
    { env, cwd: worker, stdio: 'inherit' },
  )
  // Console launchers embed the temporary interpreter path; inference runs modules directly.
  await rm(join(root, 'python', 'Scripts'), { recursive: true, force: true })
  await cp(
    join(worker, 'src', 'redencut_speech_worker'),
    join(packages, 'redencut_speech_worker'),
    {
      recursive: true,
      filter: (path) => !path.endsWith('__pycache__') && !path.endsWith('.pyc'),
    },
  )
  await copyFile(
    new URL('./windows/sitecustomize.py', import.meta.url),
    join(packages, 'sitecustomize.py'),
  )
  await copyFile(join(worker, 'models.json'), join(root, 'models.json'))
}

export async function buildWindowsWorker(projectRoot, bootstrapUv) {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('Worker component requires win32-x64')
  const build = join(projectRoot, '.runtime', 'build')
  const audio = join(build, 'win32-x64-audio')
  await access(join(audio, 'bin', 'ffmpeg.exe')).catch(() => {
    throw new Error('Build --component audio before --component worker')
  })
  const cache = join(projectRoot, '.runtime', 'build-cache')
  const worker = join(projectRoot, 'speech-worker')
  const lock = await readRuntimeLock()
  await verifyPythonDependencyInputs(lock, worker)
  const inputs = workerInputs(lock)
  const uv = await bootstrapUv(lock, cache)
  const archives = await downloadWindowsInputs(projectRoot, {
    pythonDistribution: inputs.pythonDistribution,
    punktTab: inputs.punktTab,
  })
  const destination = join(build, 'win32-x64-worker')
  const root = await mkdtemp(join(build, 'p-'))
  try {
    const output = join(root, 'worker')
    await mkdir(output)
    execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), [
      '-xf',
      archives.pythonDistribution,
      '-C',
      output,
    ])
    await installWorker(output, worker, uv)
    await stageNltkData(archives.punktTab, output, inputs.punktTab)
    await cp(audio, output, { recursive: true })
    await writeFile(
      join(output, 'worker-inputs.json'),
      JSON.stringify({ ...inputs, pythonDependencies: lock.pythonDependencies }, null, 2),
    )
    await rename(output, destination)
    return destination
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}
