import type { Schedule } from './EpisodeSchedule'

// recordedRms uses 4,800-frame windows at 48 kHz.
const windowSeconds = 0.1
const windowCount = 300
// The quarter-point segment contains three half-second pauses. Reserve one
// extra pause for edge alignment; individual unexplained gaps are still flagged.
const minimumAudibleWindows = windowCount - 4 * (0.5 / windowSeconds)

interface PlaybackEvidence {
  rms: number[]
  before: number[]
  after: number[]
  capture?: { startOutput: number; timestampCorrections: number }
}

export function timestampCorrections(log: string) {
  return log.match(/non[- ]monoton(?:ic|ous) DTS/gi)?.length ?? 0
}

export function assessPlayback(
  frames: number[][],
  preview: PlaybackEvidence,
  ordinary: boolean,
  schedule: Schedule,
) {
  const { before, after, capture, rms } = preview
  if (
    frames.length < 3 ||
    frames[0][0] !== before[0] ||
    frames.at(-1)![0] !== after[0] ||
    frames.some((f, i) => i && f[0] <= frames[i - 1][0])
  )
    throw new Error('Missing or unordered sustained playback samples')

  // Measure the largest loss relative to any earlier sample, even after catch-up.
  let bestOffset = 0
  let maxLossMs = 0
  let maxGapMs = 0
  for (const [i, f] of frames.entries()) {
    const offset = (f[2] - before[2]) * 1000 - (f[0] - before[0])
    bestOffset = Math.max(bestOffset, offset)
    maxLossMs = Math.max(maxLossMs, bestOffset - offset)
    if (i) maxGapMs = Math.max(maxGapMs, f[0] - frames[i - 1][0])
  }
  const findings: string[] = []
  if (maxLossMs > 250)
    findings.push('Playback clock lost over 250 ms within the sustained interval')
  if (maxGapMs > 500) findings.push('Playback observation gap exceeded 500 ms')

  // Earlier recordings include startup and seek. They cannot prove post-seek continuity.
  if (!capture)
    findings.push('Unverified playback capture: missing post-seek origin and timestamp diagnostics')
  if (capture?.timestampCorrections)
    findings.push('Playback monitor corrected non-monotonic timestamps')
  if (rms.length < windowCount) throw new Error('Incomplete monitor coverage')
  if (!capture) {
    // No reliable timestamp links old RMS bins to the player. Do not label startup
    // and shutdown silence as dropouts or mistake a lone pre-seek sound for coverage.
    if (rms.filter((value) => value > 0.01).length < minimumAudibleWindows)
      throw new Error('Insufficient sustained monitor output')
    return { maxLossMs, maxGapMs, unexpectedQuiet: null, findings }
  }
  const start = capture.startOutput
  const uncertainty = before[2] - start
  if (uncertainty < 0 || uncertainty > 0.5) findings.push('Playback monitor start timing uncertain')

  // A complete quiet window needs a scheduled pause long enough to contain it.
  // Allow one monitor window for device buffering, plus the measured recorder startup interval.
  const pauses = ordinary
    ? []
    : schedule.blocks.flatMap(({ delay }) => {
        const from = delay.exportFrame / schedule.rate
        const to = from + delay.frames / schedule.rate
        return to - from >= windowSeconds && to >= start - 1 && from <= after[2] + 1
          ? [{ from, to }]
          : []
      })
  const unexpectedQuiet: number[] = []
  const observed = rms.slice(0, windowCount)
  for (const [i, level] of observed.entries()) {
    if (level > 0.01) continue
    const time = start + i * windowSeconds
    if (
      !pauses.some(
        ({ from, to }) => time + Math.min(0.5, uncertainty) + windowSeconds >= from && time <= to,
      )
    )
      unexpectedQuiet.push(i)
  }
  if (observed.filter((value) => value > 0.01).length < minimumAudibleWindows)
    throw new Error('Insufficient sustained monitor output')
  if (unexpectedQuiet.length) findings.push('Playback monitor silent outside scheduled pauses')
  return { maxLossMs, maxGapMs, unexpectedQuiet, findings }
}
