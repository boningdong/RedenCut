import { expect, it } from 'vitest'
import { compare, distribution, summarize } from '../episode/EpisodeReport'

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
    deltaX: i % 2 ? 0 : 80,
    ms: 10,
    at: i * 100,
    before: 0,
    after: 1,
  }))
  return {
    variant: 'ordinary',
    environment: { machine: 'test' },
    build: { renderer: 'app', instrumented: 'probe' },
    directory: 'run',
    manifest: {
      scheduleSha256: 'schedule',
      projects: [
        { variant: 'ordinary', redactions: 64, words: 7680, clips: 321, projectSha256: 'project' },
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
    edits: Array.from({ length: 12 }, (_, i) => ({
      action: ['move', 'start', 'end'][i % 3],
      samples: Array(3).fill([10, 1, 2, 3]),
      cancellation: i % 2 ? 10 : null,
    })),
    preview: {
      before: frames[1],
      after: frames[300],
      start: { ms: 10 },
      seekMs: 10,
      seek: { position: 958 },
      diagnostics: { maximumQueuedFrames: 96000, maximumReadFrames: 500, underruns: 0 },
      rms: Array(300).fill(0.1),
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
