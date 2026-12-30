import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, stat } from 'node:fs/promises'
import { release } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { offlineEnvironment } from '../../src/main/speech/inferenceEnvironment'
import { SpeechWorkerClient } from '../../src/main/speech/SpeechWorkerClient'
import type { FullSettings, Settings } from './SpeechMatrix'
import { pcmWaveDuration } from './PcmWaveDuration'

async function digest(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function snapshot(root: string) {
  const names = await readdir(root, { recursive: true })
  const files: Record<string, string> = {}
  for (const name of names.sort()) {
    const path = join(root, name)
    if ((await stat(path)).isFile()) files[name] = await digest(path)
  }
  if (!Object.keys(files).length) throw new Error(`Empty model snapshot: ${root}`)
  return files
}

export async function identities(config: Settings) {
  const { size, mtimeMs } = await stat(config.audio)
  const common = {
    fingerprint: { byteLength: size, modifiedTimeMs: mtimeMs, sha256: await digest(config.audio) },
    model: await digest(config.model),
    cpu: await digest(config.cpu),
    vulkan: await digest(config.vulkan),
  }
  if (config.mode === 'recognition') return common
  return {
    ...common,
    alignment: await snapshot(config.alignment),
    diarization: await snapshot(config.diarization),
    python: await digest(config.python),
    ffmpeg: await digest(join(dirname(config.ffprobe), 'ffmpeg.exe')),
    ffprobe: await digest(config.ffprobe),
    manifest: await digest(join(config.worker, 'models.json')),
  }
}

export async function workerOptions(config: FullSettings) {
  const root = join(config.output, 'private')
  await mkdir(root)
  const cwd = join(root, 'work')
  const directories = {
    TEMP: join(root, 'temp'),
    TMP: join(root, 'temp'),
    HOME: join(root, 'home'),
    USERPROFILE: join(root, 'home'),
    APPDATA: join(root, 'roaming'),
    LOCALAPPDATA: join(root, 'local'),
    HF_HOME: join(root, 'hf'),
    TORCH_HOME: join(root, 'torch'),
    MPLCONFIGDIR: join(root, 'mpl'),
    XDG_CACHE_HOME: join(root, 'cache'),
  }
  for (const path of new Set([cwd, ...Object.values(directories)])) await mkdir(path)
  const env = offlineEnvironment({
    ...directories,
    SystemRoot: process.env.SystemRoot,
    PATH: dirname(config.ffprobe),
    NLTK_DATA: config.nltk,
    REDENCUT_SPEECH_MANIFEST: join(config.worker, 'models.json'),
    PYTHONUTF8: '1',
    PYANNOTE_METRICS_ENABLED: '0',
    // Match the verified Windows worker probe across all recognition thread counts.
    OMP_NUM_THREADS: '3',
    OPENBLAS_NUM_THREADS: '1',
  })
  return { cwd, env }
}

export async function prepare(config: Settings) {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('Requires native Windows x64')
  const env = {
    SystemRoot: process.env.SystemRoot,
    PATH: join(process.env.SystemRoot!, 'System32'),
    TEMP: config.output,
    TMP: config.output,
  }
  const hardware = JSON.parse(
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        '$ErrorActionPreference="Stop"; @{cpu=Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors; gpu=@(Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion)} | ConvertTo-Json -Depth 4',
      ],
      { encoding: 'utf8' },
    ),
  )
  if (
    !hardware.gpu.some(
      (gpu: { Name: string; DriverVersion: string }) =>
        /Radeon.*780M/i.test(gpu.Name) && gpu.DriverVersion,
    )
  )
    throw new Error('Missing Radeon 780M driver inventory')
  const host = { hardware, windows: release(), node: process.version }
  if (config.mode === 'recognition')
    return {
      env,
      metadata: { ...host, duration: pcmWaveDuration(config.audio) },
    }
  const options = await workerOptions(config)
  const duration = Number(
    execFileSync(
      config.ffprobe,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', config.audio],
      { env, encoding: 'utf8' },
    ),
  )
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error('Expected positive fixture duration')
  const python = JSON.parse(
    execFileSync(
      config.python,
      [
        '-c',
        'import json,sys,torch,redencut_speech_worker as worker; print(json.dumps(dict(torch=torch.__version__,torchPath=torch.__file__,cuda=torch.version.cuda,hip=torch.version.hip,threads=torch.get_num_threads(),worker=worker.__file__,utf8=sys.flags.utf8_mode,echo=sys.stdin.read())))',
      ],
      { ...options, encoding: 'utf8', input: '语音测试' },
    ),
  )
  if (!python.torch.endsWith('+cpu') || python.cuda || python.hip || python.threads !== 3)
    throw new Error(
      `Expected CPU-only Torch with three threads, got ${python.torch} (${python.threads})`,
    )
  if (!python.utf8 || python.echo !== '语音测试') throw new Error('Worker UTF-8 round-trip failed')
  const packages = join(dirname(config.python), 'Lib', 'site-packages')
  for (const [name, path] of [
    ['redencut_speech_worker', python.worker],
    ['torch', python.torchPath],
  ]) {
    if (resolve(path).toLowerCase() !== join(packages, name, '__init__.py').toLowerCase())
      throw new Error(`Unexpected ${name} import: ${path}`)
  }
  const worker = new SpeechWorkerClient(config.python, ['-m', 'redencut_speech_worker'], options)
  await worker.preflight(new AbortController().signal)
  return {
    env,
    worker,
    metadata: { ...host, duration, python, workerOptions: options },
  }
}
