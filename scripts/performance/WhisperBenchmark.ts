import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { TranscriptionResult } from '../../src/shared/transcriber.types'
import type { Settings, Trial } from './SpeechMatrix'
import { validateIntervals } from './SpeechMatrix'

export function invocation(config: Settings, trial: Trial, prefix: string) {
  const cpu = trial.device === null
  return {
    binary: cpu ? config.cpu : config.vulkan,
    overrides: cpu ? {} : { GGML_VK_DISABLE_COOPMAT: '1' },
    args: [
      '-m',
      config.model,
      '-f',
      config.audio,
      '-l',
      config.language,
      '--output-json-full',
      '-of',
      prefix,
      '--threads',
      String(trial.threads),
      ...(cpu ? ['--no-gpu'] : ['--device', String(trial.device)]),
    ],
  }
}

// whisper.cpp v1.9.3 prints "using" before backend initialization can fail.
function requireModelAllocation(log: string, expected: string) {
  let found = false
  for (const line of log.split(/\r?\n/)) {
    const allocation = /^whisper_model_load:\s+(CPU|Vulkan\d+)\s+total size\b(.*)$/.exec(line)
    if (!allocation) continue
    const [, backend, diagnostic] = allocation
    const size = Number(/^\s*=\s*(\d+(?:\.\d+)?)\s+MB\s*$/.exec(diagnostic)?.[1])
    if (!Number.isFinite(size) || size <= 0)
      throw new Error(`Invalid ${backend} model allocation: ${diagnostic}`)
    // A Vulkan model can also have CPU buffers, but no other GPU may be selected.
    if (backend !== 'CPU' && backend !== expected)
      throw new Error(`Conflicting model allocation: expected ${expected}, got ${backend}`)
    if (backend === expected) found = true
  }
  if (!found) throw new Error(`Missing ${expected} model allocation`)
}

export function observedDevice(log: string, trial: Trial) {
  function requireValue(pattern: RegExp, expected: string, label: string) {
    const values = Array.from(log.matchAll(pattern), (match) => match[1].trim())
    if (!values.length || values.some((value) => value !== expected))
      throw new Error(`Missing or conflicting ${label}: expected ${expected}`)
  }
  requireValue(/^system_info: n_threads\s*=\s*(\d+)/gm, String(trial.threads), 'threads')
  requireValue(
    /^whisper_init\w*: use gpu\s*=\s*(\d+)/gm,
    trial.device === null ? '0' : '1',
    'GPU mode',
  )
  if (/failed to initialize|device lost|fall(?:ing)? back to CPU|CPU fallback/i.test(log))
    throw new Error('Backend failure or CPU fallback')
  if (trial.device === null) {
    if (/whisper_backend_init_gpu: using /.test(log)) throw new Error('Unexpected GPU use')
    requireModelAllocation(log, 'CPU')
    return 'CPU'
  }
  if (/whisper_backend_init_gpu: no GPU found/i.test(log)) throw new Error('No GPU found')
  requireValue(/^whisper_init\w*: gpu_device\s*=\s*(\d+)/gm, String(trial.device), 'device index')
  const backend = `Vulkan${trial.device}`
  requireValue(
    /^whisper_backend_init_gpu: using (\S+) backend/gm,
    backend,
    'selected Vulkan backend',
  )
  requireModelAllocation(log, backend)
  const names = Array.from(
    log.matchAll(new RegExp(`^ggml_vulkan: ${trial.device} = ([^|\\r\\n]+)`, 'gm')),
    (m) => m[1].trim(),
  )
  if (new Set(names).size !== 1 || !/^AMD Radeon(?:\(TM\))? 780M\b/i.test(names[0]))
    throw new Error(`Missing or conflicting Radeon 780M name for ${backend}`)
  return `${backend}: ${names[0]}`
}

const offsets = z.object({ from: z.number(), to: z.number() })
const whisperJson = z.object({
  result: z.object({ language: z.string() }),
  transcription: z.array(
    z.object({
      text: z.string(),
      offsets,
      tokens: z.array(z.object({ text: z.string(), offsets: offsets.optional() })).optional(),
    }),
  ),
})
export function parseTranscript(raw: unknown, config: Settings, duration: number, args: string[]) {
  const parsed = whisperJson.parse(raw)
  const segments = parsed.transcription.map(({ text, offsets, tokens }) => ({
    text,
    sourceStart: offsets.from / 1000,
    sourceEnd: offsets.to / 1000,
    tokens: tokens
      ?.filter((token) => !token.text.startsWith('[_'))
      .map(({ text, offsets }) =>
        offsets && offsets.from >= 0 && offsets.to > offsets.from && offsets.to <= duration * 1000
          ? { text, sourceStart: offsets.from / 1000, sourceEnd: offsets.to / 1000 }
          : { text },
      ),
  }))
  validateIntervals('recognition segments', segments, duration)
  const text = segments
    .map((s) => s.text)
    .join(' ')
    .trim()
  if (!text || parsed.result.language !== config.language)
    throw new Error('Empty transcript or unexpected language')
  return {
    text,
    evidence: segments,
    detectedLanguage: config.language,
    verbatimCapability: 'best-effort-verbatim',
    provenance: {
      engineId: 'whisper.cpp',
      engineVersion: config.revision,
      modelId: basename(config.model),
      configHash: createHash('sha256').update(JSON.stringify(args)).digest('hex'),
      artifactSchemaVersion: 1,
      createdAt: new Date().toISOString(),
    },
  } satisfies TranscriptionResult
}

export async function recognize(
  config: Settings,
  trial: Trial,
  prefix: string,
  duration: number,
  env: NodeJS.ProcessEnv,
  record: Record<string, unknown>,
) {
  const { binary, args, overrides } = invocation(config, trial, prefix)
  Object.assign(record, { binary, args, overrides })
  try {
    const { stderr } = await promisify(execFile)(binary, args, {
      env: { ...env, ...overrides },
      maxBuffer: 32 * 1024 * 1024,
    })
    record.stderr = stderr
    const observed = observedDevice(stderr, trial)
    const result = parseTranscript(
      JSON.parse(await readFile(`${prefix}.json`, 'utf8')),
      config,
      duration,
      args,
    )
    return { observed, result }
  } catch (error) {
    if (error instanceof Error && 'stderr' in error) record.stderr = error.stderr
    throw error
  }
}
