import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { release } from 'node:os'
import { dirname, join } from 'node:path'
import { offlineEnvironment } from '../../src/main/speech/inferenceEnvironment'
import { SpeechWorkerClient } from '../../src/main/speech/SpeechWorkerClient'
import type { Settings } from './SpeechMatrix'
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
    ffprobe: await digest(config.ffprobe),
    manifest: await digest(join(config.worker, 'models.json')),
  }
}

export async function prepare(config: Settings) {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('Requires native Windows x64')
  const base = {
    SystemRoot: process.env.SystemRoot,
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
      env: offlineEnvironment({ ...base, PATH: join(process.env.SystemRoot!, 'System32') }),
      metadata: { ...host, duration: pcmWaveDuration(config.audio) },
    }
  const env = offlineEnvironment({
    ...base,
    PATH: dirname(config.ffprobe),
    HF_HOME: join(config.output, 'hf'),
    TORCH_HOME: join(config.output, 'torch'),
    PYTHONPATH: join(config.worker, 'src'),
    NLTK_DATA: config.nltk,
    REDENCUT_SPEECH_MANIFEST: join(config.worker, 'models.json'),
  })
  const options = { env, cwd: config.worker, encoding: 'utf8' as const }
  const duration = Number(
    execFileSync(
      config.ffprobe,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', config.audio],
      options,
    ),
  )
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error('Expected positive fixture duration')
  const torch = JSON.parse(
    execFileSync(
      config.python,
      [
        '-c',
        'import torch,json; print(json.dumps([torch.__version__,torch.__file__,torch.version.cuda,torch.version.hip]))',
      ],
      options,
    ),
  )
  if (!torch[0].endsWith('+cpu') || torch[2] || torch[3])
    throw new Error(`Expected CPU-only Torch, got ${torch[0]}`)
  const worker = new SpeechWorkerClient(config.python, ['-m', 'redencut_speech_worker'], {
    env,
    cwd: config.worker,
  })
  await worker.preflight(new AbortController().signal)
  return {
    env,
    worker,
    metadata: { ...host, duration, torch },
  }
}
