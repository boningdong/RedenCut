import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { episodeSchedule } from './EpisodeSchedule'
import { assessPlayback } from './EpisodePlayback'

const timing = z.number().nonnegative()
const wheel = [
  [0, -120],
  [80, 0],
  [-80, 0],
  [0, 120],
]
const navigation = z
  .array(
    z.object({
      deltaX: z.number(),
      deltaY: z.number(),
      ms: timing,
      at: timing,
      before: timing,
      after: timing,
    }),
  )
  .length(12)
  .refine(
    (actions) =>
      actions.every(({ deltaX, deltaY, at, before, after }, i) => {
        const [x, y] = wheel[i % wheel.length]
        return (
          deltaX === x &&
          deltaY === y &&
          (!i || at > actions[i - 1].at) &&
          (x ? after - before === x : (after - before) * y < 0)
        )
      }),
    'Missing or incorrect navigation sequence',
  )
const bounds = z.tuple([timing, timing]).refine(([start, end]) => end > start)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
// Keep indices aligned with the renderer sample in EpisodeProbe.
const frame = z.array(z.number()).length(9)
const view = z.object({
  width: z.number().positive(),
  zoom: z.string(),
  mounted: timing,
  visible: timing,
  canvases: timing,
  words: timing,
  clips: timing,
  extent: timing,
  scroll: timing,
})
const report = z.object({
  variant: z.enum(['ordinary', 'equivalent', 'native']),
  environment: z.record(z.string(), z.unknown()),
  build: z.object({ renderer: z.string(), instrumented: z.string() }),
  directory: z.string(),
  manifest: z.object({
    scheduleSha256: digest,
    projects: z.array(
      z.object({
        variant: z.string(),
        redactions: timing,
        words: timing,
        clips: timing,
        projectSha256: digest,
        mediaSha256: digest,
        transcriptSha256: digest,
        tracks: timing,
        bakedSilences: timing,
        nativeDelays: timing,
        durationSeconds: timing,
      }),
    ),
  }),
  overview: view,
  close: view,
  pausedOverview: navigation,
  playingOverview: navigation,
  pausedClose: navigation,
  playingClose: navigation,
  playStart: z.object({ ms: timing }),
  resume: z.object({ ms: timing }),
  edits: z
    .array(
      z
        .object({
          action: z.enum(['move', 'start', 'end']),
          cancel: z.boolean(),
          original: bounds,
          released: bounds,
          restored: bounds,
          samples: z.array(z.array(timing).length(4)).length(3),
          cancellation: timing.nullable(),
        })
        .refine(({ action, cancel, cancellation, original, samples, released, restored }) => {
          const [, start, end] = samples.at(-1)!
          return (
            (cancellation !== null) === cancel &&
            isDeepStrictEqual(original, restored) &&
            isDeepStrictEqual(released, cancel ? original : [start, end]) &&
            (action === 'end' ? start === original[0] : start > original[0]) &&
            (action === 'start' ? end === original[1] : end > original[1])
          )
        }, 'Invalid release or restoration'),
    )
    .length(12),
  frames: z.array(frame).min(2),
  preview: z.object({
    before: frame,
    after: frame,
    start: z.object({ ms: timing }),
    seekMs: timing,
    seek: z.object({ position: timing }),
    diagnostics: z.object({
      maximumQueuedFrames: timing,
      maximumReadFrames: timing,
      underruns: timing,
    }),
    rms: z.array(timing),
    capture: z.object({ startOutput: timing, timestampCorrections: timing.int() }).optional(),
  }),
  export: z.object({
    ms: timing,
    stream: z.object({ duration_ts: timing, sample_rate: z.literal('48000') }),
    boundaries: z.array(z.object({ errors: z.array(timing).length(3) })).length(3),
  }),
})

export function distribution(values: number[]) {
  if (!values.length || values.some((v) => !Number.isFinite(v) || v < 0))
    throw new Error('Missing or invalid observations')
  const sorted = [...values].sort((a, b) => a - b)
  const nth = (p: number) => sorted[Math.ceil(p * sorted.length) - 1]
  return { count: values.length, median: nth(0.5), p95: nth(0.95), worst: nth(1) }
}

function detailCounts(variant: string, viewport: z.infer<typeof view>) {
  const schedule = episodeSchedule()
  const ordinary = variant === 'ordinary'
  const extent = ordinary ? schedule.sourceFrames : schedule.bakedFrames
  const scale = (viewport.extent - viewport.width) / extent
  let visible = 0,
    narrow = 0,
    offscreen = 0
  for (const { redaction } of schedule.blocks) {
    if (ordinary && !redaction.ordinary) continue
    const start =
      (ordinary ? redaction.sourceFrame : redaction.bakedFrame) * scale - viewport.scroll
    const width = redaction.frames * scale
    if (start + width <= 0 || start >= viewport.width) offscreen += 2
    else visible += 2
    if (width < 16) narrow += 2
  }
  return {
    ...viewport,
    visibleRanges: visible,
    narrowRanges: narrow,
    offscreenRanges: offscreen,
    offscreenMounted: viewport.mounted - viewport.visible,
  }
}

export function summarize(input: unknown) {
  const data = report.parse(input)
  const project = data.manifest.projects.find((p) => p.variant === data.variant)
  if (
    !project ||
    data.overview.words !== project.words * 2 ||
    data.overview.clips !== project.clips ||
    data.close.words !== data.overview.words ||
    data.close.clips !== data.overview.clips
  )
    throw new Error('Loaded fixture mismatch')
  const metrics: Record<string, number> = {}
  const samples: Record<string, ReturnType<typeof distribution>> = {}
  const add = (name: string, values: number[]) => {
    const stats = distribution(values)
    samples[name] = stats
    metrics[`${name}.p95`] = stats.p95
  }
  for (const condition of [
    'pausedOverview',
    'playingOverview',
    'pausedClose',
    'playingClose',
  ] as const) {
    const actions = data[condition]
    add(
      `${condition}.zoomMs`,
      actions.filter((a) => !a.deltaX).map((a) => a.ms),
    )
    add(
      `${condition}.panMs`,
      actions.filter((a) => a.deltaX).map((a) => a.ms),
    )
    const frames = data.frames.filter((f) => f[0] >= actions[0].at && f[0] <= actions.at(-1)!.at)
    add(
      `${condition}.frameMs`,
      frames.slice(1).map((f, i) => f[0] - frames[i][0]),
    )
    if (condition.startsWith('playing') && frames[0][2] >= frames.at(-1)![2])
      throw new Error(`No progress: ${condition}`)
  }
  for (const action of ['move', 'start', 'end']) {
    const gestures = data.edits.filter((e) => e.action === action)
    if (gestures.length !== 4 || gestures.filter((e) => e.cancellation !== null).length !== 2)
      throw new Error(`Missing commit or cancellation for ${action}`)
    add(
      `drag.${action}Ms`,
      gestures.flatMap((e) => e.samples.map((s) => s[0])),
    )
  }
  add(
    'cancelMs',
    data.edits.flatMap((e) => (e.cancellation === null ? [] : [e.cancellation])),
  )
  add('previewStartMs', [data.playStart.ms, data.resume.ms, data.preview.start.ms])
  const { before, after, diagnostics } = data.preview
  const sustained = data.frames.filter((f) => f[0] >= before[0] && f[0] <= after[0])
  const updates = sustained.filter((f, i) => !i || f[1] !== sustained[i - 1][1])
  const ordered = sustained
    .slice(1)
    .map((f, i) => ({
      at: f[0],
      ms: f[0] - sustained[i][0],
      playhead: f[1],
      output: f[2],
      heap: f[8],
    }))
    .sort((a, b) => a.ms - b.ms)
  add(
    'playheadMs',
    updates.slice(1).map((f, i) => f[0] - updates[i][0]),
  )
  add(
    'sustainedFrameMs',
    sustained.slice(1).map((f, i) => f[0] - sustained[i][0]),
  )
  if (before[6] <= data.frames[0][6] || before[7] <= data.frames[0][7])
    throw new Error('Missing geometry control')
  if (sustained.some((f) => f[4] !== before[4] || f[5] !== before[5]))
    throw new Error('Viewport changed during geometry measurement')
  const heap = data.frames.map((f) => f[8])
  const schedule = episodeSchedule()
  const expected =
    data.variant === 'ordinary' ? schedule.ordinaryExportFrames : schedule.denseExportFrames
  const error = Math.max(...data.export.boundaries.flatMap((b) => b.errors))
  const continuity = assessPlayback(sustained, data.preview, data.variant === 'ordinary', schedule)
  const findings: string[] = [...continuity.findings]
  const quarter = expected / schedule.rate / 4
  const tolerance = expected / schedule.rate / data.overview.width + 1
  if (Math.abs(data.preview.seek.position - quarter) > tolerance)
    throw new Error('Seek missed quarter point')
  if (after[0] - before[0] < 29900) throw new Error('Insufficient sustained playback evidence')
  if (data.overview.mounted >= project.redactions || data.overview.canvases !== 2)
    findings.push('Overview detail or canvas count unexpected')
  if (data.export.stream.duration_ts !== expected || error > 2 / 32768)
    findings.push('Decoded export differs from expected audio')
  if (diagnostics.underruns) findings.push('Preview reported underruns')
  if (diagnostics.maximumQueuedFrames > 3 * schedule.rate)
    findings.push('Preview queue exceeded three seconds')
  if (after[6] !== before[6] || after[7] !== before[7])
    findings.push('Geometry rebuilt during sustained playback')
  if (data.close.mounted > data.close.visible)
    findings.push('Offscreen detail remains mounted at close zoom')
  Object.assign(metrics, {
    seekMs: data.preview.seekMs,
    exportMs: data.export.ms,
    peakHeapBytes: Math.max(...heap),
    underruns: diagnostics.underruns,
    overviewDetail: data.overview.mounted,
    closeDetail: data.close.mounted,
  })
  return {
    variant: data.variant,
    environment: data.environment,
    build: data.build,
    directory: data.directory,
    schedule: data.manifest.scheduleSha256,
    project,
    overview: detailCounts(data.variant, data.overview),
    close: detailCounts(data.variant, data.close),
    samples,
    metrics,
    findings,
    heapBytes: { before: heap[0], after: heap.at(-1), peak: metrics.peakHeapBytes },
    playback: {
      capture: data.preview.capture ?? null,
      continuity,
      typicalFrame: ordered[Math.floor(ordered.length / 2)],
      slowFrame: ordered.at(-1),
      elapsedMs: after[0] - before[0],
      outputSeconds: after[2] - before[2],
      updates: updates.length,
      geometryBuilds: after[6] - before[6],
      detailBuilds: after[7] - before[7],
      underruns: after[3] - before[3],
      diagnostics,
    },
    export: { frames: data.export.stream.duration_ts, expected, error },
  }
}

export function compare(before: ReturnType<typeof summarize>, after: ReturnType<typeof summarize>) {
  const paired = before.variant === 'equivalent' && after.variant === 'native'
  if (
    !isDeepStrictEqual(before.environment, after.environment) ||
    before.schedule !== after.schedule ||
    (!paired && !isDeepStrictEqual(before.project, after.project)) ||
    (paired &&
      (before.project.tracks !== after.project.tracks ||
        before.project.clips !== after.project.clips ||
        before.project.words !== after.project.words ||
        before.project.redactions !== after.project.redactions)) ||
    (['overview', 'close'] as const).some((view) => {
      const a = before[view],
        b = after[view]
      return (
        a.width !== b.width || a.zoom !== b.zoom || a.extent !== b.extent || a.scroll !== b.scroll
      )
    })
  )
    throw new Error('Incompatible episode measurements')
  const changes = Object.keys(before.metrics).map((name) => {
    const base = before.metrics[name],
      candidate = after.metrics[name]
    if (!Number.isFinite(candidate) || !Number.isFinite(base))
      throw new Error(`Missing metric ${name}`)
    const delta = candidate - base
    return {
      name,
      base,
      candidate,
      delta,
      percent: base ? (100 * delta) / base : null,
      increased: delta > 0,
    }
  })
  return { before, after, changes }
}

export function readSummary(path: string) {
  return summarize(JSON.parse(readFileSync(path, 'utf8')))
}
