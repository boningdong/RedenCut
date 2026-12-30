import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { Settings, compare, schedule, summarize } from './SpeechMatrix'
import { invocation, observedDevice, parseTranscript, recognize } from './WhisperBenchmark'
import { identities, workerOptions } from './WindowsSpeechRuntime'
import { pcmWaveDuration } from './PcmWaveDuration'
import { measureRecognition, measureTrial, smoke, workerPhase } from './SpeechTrial'
import { inspectAlignment } from './AlignmentOrdering'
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
assert.equal(config.mode, 'full')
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

const recognition = Settings.parse({
  mode: 'recognition',
  audio: config.audio,
  language: config.language,
  model: config.model,
  cpu: config.cpu,
  vulkan: config.vulkan,
  revision: config.revision,
  output: config.output,
})

void test('only explicit recognition mode permits omitted worker settings', () => {
  assert.deepEqual(Settings.parse({ ...config, mode: 'full' }), config)
  assert.deepEqual(schedule(recognition), plan)
  for (const mode of [undefined, 'full', 'other'])
    assert.throws(() => Settings.parse({ ...recognition, mode }))
  assert.throws(() => Settings.parse({ ...config, mode: 'recognition' }))
})

void test('isolates Python work, profile and caches before preflight without inheriting credentials', async (t) => {
  assert.equal(config.mode, 'full')
  const dir = mkdtempSync(join(tmpdir(), 'worker-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const parent = { ...process.env }
  const { env, cwd } = await workerOptions({ ...config, output: dir })
  assert.deepEqual({ ...process.env }, parent)
  for (const path of [
    cwd,
    ...[
      'TEMP',
      'TMP',
      'HOME',
      'USERPROFILE',
      'APPDATA',
      'LOCALAPPDATA',
      'HF_HOME',
      'TORCH_HOME',
      'MPLCONFIGDIR',
      'XDG_CACHE_HOME',
    ].map((key) => env[key]),
  ]) {
    assert.ok(path && path.startsWith(join(dir, 'private')) && existsSync(path))
  }
  for (const name of ['HF_TOKEN', 'PYTHONPATH', 'GGML_VK_DISABLE_COOPMAT'])
    assert.equal(env[name], undefined)
  for (const name of [
    'PYTHONUTF8',
    'HF_HUB_OFFLINE',
    'TRANSFORMERS_OFFLINE',
    'PYTHONDONTWRITEBYTECODE',
    'PYTHONNOUSERSITE',
  ])
    assert.equal(env[name], '1')
  assert.equal(env.PYANNOTE_METRICS_ENABLED, '0')
  assert.equal(env.NLTK_DATA, config.nltk)
  await assert.rejects(workerOptions({ ...config, output: dir }), /EEXIST/)
})

void test('recognition uses only common files, with isolated Vulkan overrides in diagnostics', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'recognition-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'input')
  writeFileSync(path, 'test')
  const hashes = await identities({
    ...recognition,
    audio: path,
    cpu: path,
    vulkan: path,
    model: path,
  })
  assert.deepEqual(Object.keys(hashes).sort(), ['cpu', 'fingerprint', 'model', 'vulkan'])
  const env = { TEMP: dir }
  const missing = join(dir, 'missing.exe')
  for (const trial of [gpu, cpu]) {
    const record: Record<string, unknown> = {}
    await assert.rejects(
      recognize(
        { ...recognition, cpu: missing, vulkan: missing },
        trial,
        join(dir, 'output'),
        1,
        env,
        record,
      ),
      /ENOENT/,
    )
    assert.deepEqual(
      record.overrides,
      trial.device === null ? {} : { GGML_VK_DISABLE_COOPMAT: '1' },
    )
    assert.deepEqual(env, { TEMP: dir })
  }
})

void test('recognition matrix excludes unmeasured phases and compares against measured cpu-4', async () => {
  const result = parseTranscript(raw, recognition, 1, [])
  const samples = await Promise.all(
    plan.map(async (trial) => {
      const ticks = [0, [999, 3, 2, 4][trial.round]]
      const text = trial.name === 'cpu-4' && trial.round === 1 ? 'control' : 'other'
      return (
        await measureRecognition(
          trial,
          1,
          async () => ({ result: { ...result, text }, observed: trial.name }),
          () => ticks.shift()!,
        )
      ).sample
    }),
  )
  const report = summarize(plan, samples)
  assert.equal(report.mode, 'recognition')
  assert.deepEqual(report.summary[0].recognition, { min: 2, median: 3, max: 4 })
  assert.deepEqual(report.comparisons[0].changedText, { before: 'control', after: 'other' })
  assert.doesNotMatch(
    JSON.stringify({ report, samples }),
    /alignment|diarization|total|alignedWords|turns|units/i,
  )
  assert.throws(() => summarize(plan, samples.slice(1)), /Incomplete/)
})

void test('WAV duration skips odd metadata and rejects truncated, inconsistent or unsupported data', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pcm-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'fixture.wav')
  const wav = Buffer.alloc(58)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEJUNK', 8)
  wav.writeUInt32LE(1, 16)
  wav.write('fmt ', 22)
  wav.writeUInt32LE(16, 26)
  wav.writeUInt16LE(1, 30)
  wav.writeUInt16LE(1, 32)
  wav.writeUInt32LE(16000, 34)
  wav.writeUInt32LE(32000, 38)
  wav.writeUInt16LE(2, 42)
  wav.writeUInt16LE(16, 44)
  wav.write('data', 46)
  wav.writeUInt32LE(4, 50)
  writeFileSync(path, wav)
  assert.equal(pcmWaveDuration(path), 2 / 16000)
  for (const [offset, value] of [
    [0, 0],
    [4, 49],
    [16, 255],
    [26, 15],
    [30, 3],
    [32, 2],
    [34, 1],
    [38, 1],
    [42, 1],
    [44, 8],
    [46, 0],
    [50, 3],
    [50, 6],
  ]) {
    const invalid = Buffer.from(wav)
    invalid[offset] = value
    writeFileSync(path, invalid)
    assert.throws(() => pcmWaveDuration(path), /WAV|RIFF/)
  }
  writeFileSync(path, wav.subarray(0, 9))
  assert.throws(() => pcmWaveDuration(path), /Truncated/)
})

void test('rotates identical inputs with isolated CPU and Vulkan arguments', () => {
  assert.equal(plan.length, 20)
  assert.deepEqual(
    [0, 5, 10, 15].map((i) => plan[i].name),
    ['cpu-1', 'cpu-2', 'cpu-4', 'cpu-8'],
  )
  for (const trial of plan) {
    const { binary, args, overrides } = invocation(config, trial, 'file')
    assert.deepEqual(overrides, trial.device === null ? {} : { GGML_VK_DISABLE_COOPMAT: '1' })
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
  const projection = [{ ...output.units[0], transcriptUnitIds: ['one'] }]
  const evidence = {
    duration: 1,
    canonical: [{ id: 'one', text: 'Hello', kind: 'speech' as const }],
    segments: output.segments,
    worker: projection,
    artifact: projection,
    attributionInput: projection,
    unaligned: [],
  }
  const ordering = inspectAlignment(evidence, output)
  const samples = plan.map((trial) => {
    const ms = [100, 5, 1, 3][trial.round]
    return {
      ...trial,
      mode: 'full' as const,
      evidence,
      ordering,
      alignmentOrdering: ordering.alignmentOrdering,
      performanceValidity: 'VALID' as const,
      observed: 'test',
      times: { recognition: ms, alignment: 2, diarization: 3, total: ms + 10 },
      output,
    }
  })
  const report = summarize(plan, samples)
  assert.deepEqual(report.summary[0].recognition, { min: 1, median: 3, max: 5 })
  assert.equal(report.summary[0].total?.median, 13)
  assert.equal(report.summary[0].alignment?.median, 2)
  assert.equal(report.summary[0].diarization?.median, 3)
  assert.throws(
    () => summarize(plan, [{ ...samples[0], mode: 'recognition' }, ...samples.slice(1)]),
    /Incomplete/,
  )
  assert.throws(
    () =>
      summarize(plan, [
        { ...samples[0], times: { ...samples[0].times, total: 1 } },
        ...samples.slice(1),
      ]),
    /timing/,
  )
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
  assert.equal(config.mode, 'full')
  const requests: SpeechWorkerRequest[] = []
  const result = parseTranscript(raw, config, 1, [])
  const provenance = { ...result.provenance, engineId: 'whisperx', modelVersion: 'fixture' }
  const speakerProvenance = { ...provenance, engineId: 'pyannote.audio' }
  const run = async (request: SpeechWorkerRequest): Promise<SpeechWorkerResult> =>
    request.phase === 'alignment'
      ? {
          phase: 'alignment',
          alignment: {
            units: [
              {
                sourceStart: 0,
                sourceEnd: 0.7,
                granularity: 'word',
                transcriptUnitIds: [request.transcriptUnits![0].id],
              },
            ],
            unalignedTranscriptUnitIds: request.transcriptUnits!.slice(1).map((u) => u.id),
            provenance,
          },
        }
      : {
          phase: 'diarization',
          diarization: { turns: output.turns, provenance: speakerProvenance },
        }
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
  assert.throws(() => workerPhase({ ...requests[0], config: { device: 'cuda' } }), /CPU/)
  assert.equal(sample.analysis.granularities.word, 1)
  assert.equal(sample.analysis.attribution.completed, 1)
  await assert.rejects(
    measure(async (request) => ({ ...(await run(request)), phase: 'diarization' })),
    /Wrong worker phase/,
  )
  await assert.rejects(
    measure(async () => {
      throw new Error('worker failed')
    }),
    /worker failed/,
  )
  await assert.rejects(
    measure(async (request) =>
      request.phase === 'alignment'
        ? run(request)
        : { phase: 'diarization', diarization: { turns: [], provenance } },
    ),
    /diarization/,
  )
  const zh = { ...config, language: 'zh' as const }
  const text = '语音测试'
  const chinese = {
    ...result,
    text,
    detectedLanguage: 'zh',
    evidence: [{ ...result.evidence[0], text }],
  }
  const fingerprint = { sha256: 'a'.repeat(64), byteLength: 10, modifiedTimeMs: 10 }
  const smokeRequests: SpeechWorkerRequest[] = []
  const check = await smoke(
    zh,
    fingerprint,
    1,
    async () => ({ observed: 'Vulkan0', result: chinese }),
    { run },
    smokeRequests,
  )
  assert.equal(check.status, 'passed')
  assert.equal(check.analysis.speakers, 2)
  assert.equal('times' in check, false)
  assert.equal('summary' in check, false)
  const line = Buffer.from(JSON.stringify(smokeRequests[0]), 'utf8').toString('utf8')
  assert.equal(JSON.parse(line).alignmentSegments[0].text, text)
  await assert.rejects(
    smoke(zh, fingerprint, 1, async () => ({ observed: 'Vulkan0', result }), { run }, []),
    /Mandarin/,
  )
  await assert.rejects(
    smoke(
      zh,
      fingerprint,
      1,
      async () => ({ observed: 'Vulkan0', result: chinese }),
      {
        run: async () => {
          throw new Error('missing worker model')
        },
      },
      [],
    ),
    /missing worker model/,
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
  const smokeDir = join(dir, 'smoke')
  const file = join(dir, 'input')
  writeFileSync(file, 'placeholder')
  writeFileSync(
    settings,
    JSON.stringify({
      ...config,
      language: 'zh',
      audio: file,
      cpu: file,
      vulkan: file,
      model: file,
      alignment: join(dir, 'missing-model'),
      output: smokeDir,
    }),
  )
  const failed = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/performance/ProfileSpeech.ts', 'smoke', settings],
    { encoding: 'utf8' },
  )
  assert.equal(failed.status, 1, failed.stderr)
  assert.match(readFileSync(join(smokeDir, 'failure.json'), 'utf8'), /missing-model/)
  for (const name of ['results.json', 'summary.txt', 'smoke-result.json'])
    assert.equal(existsSync(join(smokeDir, name)), false)
})
