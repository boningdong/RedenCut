import { expect, it } from 'vitest'
import { compare, distribution, summarize } from '../episode/EpisodeReport'
import { timestampCorrections } from '../episode/EpisodePlayback'
import { episodeSchedule } from '../episode/EpisodeSchedule'

function measurements() {
  const frames = Array.from({ length: 301 }, (_, i) => [
    i * 100,
    i,
    i / 10,
    0,
    0,
    2000,
    i ? 4 : 2,
    i ? 8 : 4,
    100000,
  ])
  const view = {
    width: 1000,
    scroll: 0,
    extent: 2000,
    zoom: '100%',
    mounted: 0,
    visible: 0,
    canvases: 2,
    words: 15360,
    clips: 321,
  }
  const navigation = Array.from({ length: 12 }, (_, i) => ({
    deltaX: [0, 80, -80, 0][i % 4],
    deltaY: [-120, 0, 0, 120][i % 4],
    ms: 10,
    at: i * 100,
    before: 100,
    after: [120, 180, 20, 80][i % 4],
  }))
  return {
    variant: 'ordinary',
    environment: { machine: 'test' },
    build: { renderer: 'app', instrumented: 'probe' },
    directory: 'run',
    manifest: {
      scheduleSha256: 'a'.repeat(64),
      projects: [
        {
          variant: 'ordinary',
          redactions: 64,
          words: 7680,
          clips: 321,
          projectSha256: 'b'.repeat(64),
          mediaSha256: 'c'.repeat(64),
          transcriptSha256: 'd'.repeat(64),
          tracks: 2,
          bakedSilences: 0,
          nativeDelays: 0,
          durationSeconds: 3840,
        },
      ],
    },
    frames,
    overview: view,
    close: { ...view, zoom: '51200%', mounted: 64, visible: 2 },
    pausedOverview: navigation,
    playingOverview: navigation,
    pausedClose: navigation,
    playingClose: navigation,
    playStart: { ms: 20 },
    resume: { ms: 20 },
    edits: Array.from({ length: 12 }, (_, i) => {
      const original = [1, 3]
      const action = ['move', 'start', 'end'][Math.floor(i / 4)]
      const final = [action === 'end' ? 1 : 2, action === 'start' ? 3 : 4]
      return {
        action,
        cancel: !!(i % 2),
        original,
        restored: [...original],
        released: i % 2 ? [...original] : final,
        samples: Array(3).fill([10, ...final, 3]),
        cancellation: i % 2 ? 10 : null,
      }
    }),
    preview: {
      before: frames[1],
      after: frames[300],
      start: { ms: 10 },
      seekMs: 10,
      seek: { position: 958 },
      diagnostics: { maximumQueuedFrames: 96000, maximumReadFrames: 500, underruns: 0 },
      rms: Array(300).fill(0.1),
      capture: { startOutput: 0.1, timestampCorrections: 0 },
    },
    export: {
      ms: 100,
      stream: { duration_ts: 183936000, sample_rate: '48000' },
      boundaries: Array(3).fill({ errors: [0, 0, 0] }),
    },
  }
}

it('reports nearest-rank percentiles and an injected export slowdown', () => {
  expect(distribution([2, 8, 1, 6, 3])).toEqual({ count: 5, median: 3, p95: 8, worst: 8 })
  const raw = measurements()
  const base = summarize(raw)
  raw.export.ms = 125
  expect(compare(base, summarize(raw)).changes).toContainEqual({
    name: 'exportMs',
    base: 100,
    candidate: 125,
    delta: 25,
    percent: 25,
    increased: true,
  })
  expect(base.findings).toContain('Offscreen detail remains mounted at close zoom')
})

it('flags interrupted playback even after catch-up and rejects endpoint-only observations', () => {
  const raw = measurements()
  for (const f of raw.frames.slice(2, 22)) f[2] = raw.preview.before[2]
  const result = summarize(raw)
  expect(result.playback.continuity.maxLossMs).toBeCloseTo(2000)
  expect(result.findings).toContain('Playback clock lost over 250 ms within the sustained interval')
  raw.frames = raw.frames.filter((_, i) => i < 2 || i === 300)
  expect(() => summarize(raw)).toThrow()
})

it('rejects missing post-seek sound and flags isolated quiet windows and timestamp repairs', () => {
  const raw = measurements()
  raw.preview.rms[140] = 0
  raw.preview.capture.timestampCorrections = timestampCorrections(
    'Non-monotonic DTS; previous: 1, current: 0',
  )
  const result = summarize(raw)
  expect(result.playback.continuity.unexpectedQuiet).toEqual([140])
  expect(result.findings).toContain('Playback monitor corrected non-monotonic timestamps')
  raw.preview.rms.fill(0, 1)
  expect(() => summarize(raw)).toThrow('Insufficient sustained monitor output')
  expect(() => summarize({ ...raw, preview: { ...raw.preview, capture: undefined } })).toThrow()
})

it('allows scheduled equivalent silence but reports unrelated missing output', () => {
  const raw = measurements()
  const schedule = episodeSchedule()
  raw.variant = raw.manifest.projects[0].variant = 'equivalent'
  const start = schedule.denseExportFrames / schedule.rate / 4
  raw.preview.seek.position = start
  raw.preview.capture.startOutput = start
  raw.frames.forEach((f) => (f[2] += start))
  raw.export.stream.duration_ts = schedule.denseExportFrames
  for (const { delay } of schedule.blocks) {
    const offset = delay.exportFrame / schedule.rate - start
    if (offset >= 0 && offset < 30 && delay.frames >= schedule.rate / 2) {
      const bin = Math.ceil(offset * 10)
      raw.preview.rms.fill(0, bin, bin + 4)
    }
  }
  expect(raw.preview.rms.filter((v) => !v)).toHaveLength(12)
  expect(summarize(raw).playback.continuity.unexpectedQuiet).toEqual([])
  raw.preview.rms[60] = 0
  expect(summarize(raw).playback.continuity.unexpectedQuiet).toEqual([60])
})

it('requires matching media, transcript and viewport and complete gesture evidence', () => {
  const base = summarize(measurements())
  for (const change of [
    (a: ReturnType<typeof measurements>) => (a.close.width /= 2),
    (a: ReturnType<typeof measurements>) => (a.manifest.projects[0].mediaSha256 = 'f'.repeat(64)),
    (a: ReturnType<typeof measurements>) =>
      (a.manifest.projects[0].transcriptSha256 = 'f'.repeat(64)),
    (a: ReturnType<typeof measurements>) => (a.pausedClose[0] = a.pausedClose[1]),
    (a: ReturnType<typeof measurements>) => (a.edits[0].released = []),
    (a: ReturnType<typeof measurements>) => (a.edits[0].restored = [1, 2]),
    (a: ReturnType<typeof measurements>) => (a.edits[1].released = [2, 3]),
  ]) {
    const raw = measurements()
    change(raw)
    expect(() => compare(base, summarize(raw))).toThrow()
  }
  const equivalent = { ...base, variant: 'equivalent' as const }
  const native = {
    ...base,
    variant: 'native' as const,
    project: { ...base.project, mediaSha256: 'f'.repeat(64) },
  }
  expect(() => compare(equivalent, native)).not.toThrow()
  expect(() => compare(equivalent, { ...native, schedule: 'e'.repeat(64) })).toThrow()
})

it('refuses incomplete observations, changed fixtures, zoom and hardware', () => {
  const raw = measurements()
  const base = summarize(raw)
  for (const changed of [
    { environment: { machine: 'other' } },
    { schedule: 'other' },
    { close: { ...base.close, zoom: '200%' } },
  ]) {
    expect(() => compare(base, { ...base, ...changed })).toThrow('Incompatible')
  }
  expect(() => summarize({ ...raw, export: undefined })).toThrow()
  expect(() => summarize({ ...raw, pausedClose: [] })).toThrow()
  expect(() => summarize({ ...raw, frames: [] })).toThrow()
})

it('keeps drag and playback independent and warns about audio and geometry failures', () => {
  const raw = measurements()
  raw.preview.after[6]++
  raw.preview.diagnostics.underruns = 1
  raw.export.stream.duration_ts--
  const result = summarize(raw)
  expect(result.metrics['drag.startMs.p95']).toBe(10)
  expect(result.metrics['previewStartMs.p95']).toBe(20)
  expect(result.findings).toContain('Decoded export differs from expected audio')
  expect(result.findings).toContain('Geometry rebuilt during sustained playback')
  expect(result.findings).toContain('Preview reported underruns')
  raw.preview.seek.position = 225
  expect(() => summarize(raw)).toThrow('Seek missed quarter point')
})
