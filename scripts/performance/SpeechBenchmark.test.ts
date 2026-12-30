import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { Settings, compare, schedule, summarize } from './SpeechMatrix'
import { invocation, observedDevice, parseTranscript } from './WhisperBenchmark'
import { measureTrial } from './SpeechTrial'
import type { SpeechWorkerRequest, SpeechWorkerResult } from '../../src/shared/speechWorker.types'

const config = Settings.parse({
  audio: resolve('talk.wav'),
  language: 'en',
  model: resolve('tiny.bin'),
  alignment: resolve('en'),
  diarization: resolve('speakers'),
  python: resolve('python.exe'),
  worker: resolve('worker'),
  ffprobe: resolve('ffprobe.exe'),
  nltk: resolve('nltk_data'),
  cpu: resolve('cpu/whisper-cli.exe'),
  vulkan: resolve('gpu/whisper-cli.exe'),
  revision: 'test',
  output: resolve('out'),
})
const plan = schedule(config)
const cpu = plan[2]
const gpu = plan[4]
const cpuLog = `whisper_init_with_params_no_state: use gpu    = 0
whisper_model_load:          CPU total size = 75.00 MB
system_info: n_threads = 4 / 16 | CPU`
const gpuLog = `whisper_init_with_params_no_state: use gpu    = 1
whisper_init_with_params_no_state: gpu_device = 0
ggml_vulkan: 0 = AMD Radeon 780M Graphics (AMD) | uma: 1
whisper_model_load: Vulkan0 total size = 75.00 MB
whisper_backend_init_gpu: using Vulkan0 backend
system_info: n_threads = 4 / 16 | CPU`
const raw = {
  result: { language: 'en' },
  transcription: [{ text: 'Hello', offsets: { from: 0, to: 800 } }],
}
const output = {
  text: 'Hello',
  segments: [{ text: 'Hello', sourceStart: 0, sourceEnd: 0.8 }],
  units: [{ text: 'Hello', granularity: 'word', sourceStart: 0, sourceEnd: 0.7 }],
  turns: [
    { speakerLabel: 'A', sourceStart: 0, sourceEnd: 0.5 },
    { speakerLabel: 'B', sourceStart: 0.5, sourceEnd: 1 },
  ],
}

void test('rotates identical inputs with isolated CPU and Vulkan arguments', () => {
  assert.equal(plan.length, 20)
  assert.deepEqual(
    [0, 5, 10, 15].map((i) => plan[i].name),
    ['cpu-1', 'cpu-2', 'cpu-4', 'cpu-8'],
  )
  for (const trial of plan) {
    const { binary, args } = invocation(config, trial, 'file')
    assert.equal(binary, trial.device === null ? config.cpu : config.vulkan)
    assert.deepEqual(args, [
      '-m',
      config.model,
      '-f',
      config.audio,
      '-l',
      'en',
      '--output-json-full',
      '-of',
      'file',
      '--threads',
      String(trial.threads),
      ...(trial.device === null ? ['--no-gpu'] : ['--device', '0']),
    ])
  }
  assert.throws(() => Settings.parse({ ...config, threads: [1, 2] }))
})

void test('excludes warmups, reports range and median, rejects partial matrices', () => {
  const samples = plan.map((trial) => {
    const ms = [100, 5, 1, 3][trial.round]
    return {
      ...trial,
      observed: 'test',
      times: { recognition: ms, alignment: 2, diarization: 3, total: ms + 10 },
      output,
    }
  })
  const report = summarize(plan, samples)
  assert.deepEqual(report.summary[0].recognition, { min: 1, median: 3, max: 5 })
  assert.equal(report.summary[0].total.median, 13)
  assert.throws(() => summarize(plan, samples.slice(1)), /Incomplete/)
})

void test('reports text, timing and unmatched intervals while ignoring label renumbering', () => {
  const changed = structuredClone(output)
  changed.text = 'Bye'
  changed.segments[0].sourceEnd = 0.75
  changed.units = []
  changed.turns[0].speakerLabel = 'B'
  changed.turns[1].speakerLabel = 'A'
  const diff = compare(output, changed)
  assert.deepEqual(diff.changedText, { before: 'Hello', after: 'Bye' })
  assert.equal(diff.segmentChanges[0].after.sourceEnd, 0.75)
  assert.equal(diff.unitChanges[0].after, null)
  assert.deepEqual(diff.turnChanges, [])
  changed.turns[1].speakerLabel = 'B'
  assert.equal(compare(output, changed).turnChanges.length, 1)
})

void test('requires selected backend and allocation tied to the correct device', () => {
  assert.equal(observedDevice(cpuLog, cpu), 'CPU')
  assert.match(observedDevice(gpuLog, gpu), /780M/)
  for (const invalid of [
    gpuLog.replace('780M', '680M'),
    gpuLog.replace('using Vulkan0', 'using Vulkan1'),
    gpuLog.replace('using Vulkan0', 'enumerating Vulkan0'),
    gpuLog.replace('Vulkan0 total', 'CPU total'),
    gpuLog.replace('threads = 4', 'threads = 2'),
    gpuLog + '\nwhisper_backend_init_gpu: failed to initialize Vulkan0 backend',
    gpuLog + '\nfalling back to CPU',
    gpuLog + '\n' + cpuLog,
    cpuLog,
  ])
    assert.throws(() => observedDevice(invalid, gpu), /Missing|failure|fallback/)
  assert.throws(() => observedDevice(gpuLog, cpu))
})

for (const [backend, log, trial] of [
  ['CPU', cpuLog, cpu],
  ['Vulkan0', gpuLog, gpu],
] as const) {
  void test(`${backend} requires complete, positive, finite model allocations`, () => {
    const crlf = log.replaceAll('\n', '\r\n')
    assert.ok(observedDevice(crlf.replace('75.00 MB', '    0.01 MB'), trial).startsWith(backend))
    for (const size of [
      '0.00 MB',
      '-1 MB',
      'invalid MB',
      'NaN MB',
      'Infinity MB',
      '1e999 MB',
      `${'9'.repeat(310)}.00 MB`,
      '12.3.4 MB',
      '12 MB trailing',
      '12',
      '12 GB',
      '',
      '\r\n12 MB',
    ]) {
      const invalid = crlf.replace('75.00 MB', size)
      assert.throws(() => observedDevice(invalid, trial), /allocation/, size)
      assert.throws(() => observedDevice(`${crlf}\r\n${invalid}`, trial), /allocation/, size)
    }
  })
}

void test('a CPU allocation cannot substitute for Vulkan or conceal conflicting GPU evidence', () => {
  const mixed = `${gpuLog}\nwhisper_model_load: CPU total size = 4.00 MB`
  assert.match(observedDevice(mixed, gpu), /Vulkan0/)
  assert.throws(() => observedDevice(mixed.replace('75.00', '0.00'), gpu), /allocation/)
  const other = '\nwhisper_model_load: Vulkan1 total size = 75.00 MB'
  assert.throws(() => observedDevice(mixed + other, gpu), /allocation/)
  assert.throws(() => observedDevice(cpuLog + other, cpu), /allocation/)
})

void test('rejects malformed or empty outputs and invalid bounds', () => {
  for (const invalid of [
    {},
    { ...raw, transcription: [] },
    { ...raw, transcription: [{ text: '', offsets: { from: 100, to: 150 } }] },
  ])
    assert.throws(() => parseTranscript(invalid, config, 1, []))
  assert.throws(() => parseTranscript(raw, config, 0.5, []), /bounds/)
})

void test('times the coordinator through both CPU phases and propagates worker errors', async () => {
  const requests: SpeechWorkerRequest[] = []
  const result = parseTranscript(raw, config, 1, [])
  const provenance = result.provenance
  const run = async (request: SpeechWorkerRequest): Promise<SpeechWorkerResult> =>
    request.phase === 'alignment'
      ? {
          alignment: {
            units: [
              {
                sourceStart: 0,
                sourceEnd: 0.7,
                granularity: 'word',
                transcriptUnitIds: [request.transcriptUnits![0].id],
              },
            ],
            unalignedTranscriptUnitIds: [],
            provenance,
          },
        }
      : { diarization: { turns: output.turns, provenance } }
  const measure = (worker: typeof run) => {
    const ticks = [0, 1, 3, 5, 9, 10, 18, 20]
    return measureTrial(
      config,
      cpu,
      { sha256: 'a'.repeat(64), byteLength: 10, modifiedTimeMs: 10 },
      1,
      async () => ({ result, observed: 'CPU' }),
      { run: worker },
      requests,
      () => ticks.shift()!,
    )
  }
  const sample = await measure(run)
  assert.deepEqual(sample.times, { recognition: 2, alignment: 4, diarization: 8, total: 20 })
  assert.deepEqual(
    requests.map((r) => [r.phase, r.config.device]),
    [
      ['alignment', 'cpu'],
      ['diarization', 'cpu'],
    ],
  )
  assert.deepEqual(compare(output, sample.output).turnChanges, [])
  await assert.rejects(
    measure(async () => {
      throw new Error('worker failed')
    }),
    /worker failed/,
  )
  await assert.rejects(
    measure(async (request) =>
      request.phase === 'alignment' ? run(request) : { diarization: { turns: [], provenance } },
    ),
    /diarization/,
  )
})

void test('missing fixture exits unsuccessfully and retains failure without a comparison', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'speech benchmark-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const settings = join(dir, 'settings.json')
  const destination = join(dir, 'output')
  writeFileSync(
    settings,
    JSON.stringify({ ...config, audio: join(dir, randomUUID()), output: destination }),
  )
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/performance/ProfileSpeech.ts', 'run', settings],
    { encoding: 'utf8' },
  )
  assert.equal(result.status, 1, result.stderr)
  assert.match(readFileSync(join(destination, 'failure.json'), 'utf8'), /ENOENT/)
  assert.equal(existsSync(join(destination, 'results.json')), false)
})
