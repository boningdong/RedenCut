import { z } from 'zod'
import { isAbsolute } from 'node:path'
import { orderingReport } from './OrderingReport'
import type { Assessment } from './OrderingReport'

const path = z.string().refine(isAbsolute, 'Expected absolute path')
const commonSettings = z
  .object({
    audio: path,
    language: z.enum(['en', 'zh']),
    model: path,
    cpu: path,
    vulkan: path,
    revision: z.string().trim().min(1),
    output: path,
    threads: z
      .array(z.number().int().positive())
      .default([1, 2, 4, 8])
      .refine(
        (values) =>
          values.includes(4) && values.length >= 2 && new Set(values).size === values.length,
        'Use distinct CPU counts including 4 and at least one other count',
      ),
    device: z.number().int().nonnegative().default(0),
    repetitions: z.number().int().positive().default(3),
  })
  .strict()
export const Settings = z.union([
  commonSettings.extend({ mode: z.literal('recognition') }),
  commonSettings.extend({
    mode: z.literal('full').default('full'),
    alignment: path,
    diarization: path,
    python: path,
    worker: path,
    nltk: path,
    ffprobe: path,
  }),
])
export type Settings = z.infer<typeof Settings>
export type FullSettings = Extract<Settings, { mode: 'full' }>

export function schedule({ threads, device, repetitions }: Settings) {
  const variants = [
    ...threads.map((count) => ({
      name: `cpu-${count}`,
      threads: count,
      device: null as number | null,
    })),
    { name: `vulkan-${device}`, threads: 4, device },
  ]
  return Array.from({ length: repetitions + 1 }, (_, round) =>
    variants.map((_, index) => ({ ...variants[(index + round) % variants.length], round })),
  ).flat()
}
export type Trial = ReturnType<typeof schedule>[number]
export type Interval = { sourceStart: number; sourceEnd: number }
export type Transcript = {
  text: string
  segments: (Interval & { text: string })[]
}
export type Output = Transcript & {
  units: (Interval & { granularity: string; text: string })[]
  turns: (Interval & { speakerLabel: string })[]
}
export type Times = Record<'recognition' | 'alignment' | 'diarization' | 'total', number>
export type Sample = Trial & { observed: string } & (
    | { mode: 'recognition'; times: Pick<Times, 'recognition'>; output: Transcript }
    | ({ mode: 'full'; times: Times; output: Output } & Assessment)
  )

export function validateIntervals(name: string, intervals: Interval[], duration: number) {
  if (!intervals.length) throw new Error(`Empty ${name}`)
  intervals.forEach(({ sourceStart, sourceEnd }, i) => {
    if (!(
      Number.isFinite(duration) &&
      Number.isFinite(sourceStart) &&
      Number.isFinite(sourceEnd) &&
      sourceStart >= 0 &&
      sourceStart < sourceEnd &&
      sourceEnd <= duration &&
      (!i || sourceStart >= intervals[i - 1].sourceStart)
    ))
      throw new Error(
        `Unordered or out-of-bounds ${name} interval ${i + 1}: ${sourceStart}..${sourceEnd} / ${duration}`,
      )
  })
}

function canonicalTurns(turns: Output['turns']) {
  const labels = new Map<string, number>()
  return turns.map(({ speakerLabel, sourceStart, sourceEnd }) => {
    if (!labels.has(speakerLabel)) labels.set(speakerLabel, labels.size)
    return { sourceStart, sourceEnd, speaker: labels.get(speakerLabel) }
  })
}

function differences(before: Interval[], after: Interval[]) {
  return Array.from({ length: Math.max(before.length, after.length) }, (_, index) => ({
    index,
    before: before[index] ?? null,
    after: after[index] ?? null,
  })).filter((pair) => JSON.stringify(pair.before) !== JSON.stringify(pair.after))
}

function compareTranscript(control: Transcript, actual: Transcript) {
  return {
    sameText: control.text === actual.text,
    changedText: control.text === actual.text ? null : { before: control.text, after: actual.text },
    segments: actual.segments.length,
    segmentChanges: differences(control.segments, actual.segments),
  }
}

export function compare(control: Output, actual: Output) {
  return {
    ...compareTranscript(control, actual),
    alignedWords: actual.units.filter((unit) => unit.granularity === 'word').length,
    alignedUnits: actual.units.length,
    unitChanges: differences(control.units, actual.units),
    turns: actual.turns.length,
    turnChanges: differences(canonicalTurns(control.turns), canonicalTurns(actual.turns)),
  }
}

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return {
    min: sorted[0],
    median: (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2,
    max: sorted[sorted.length - 1],
  }
}

export function summarize(
  plan: Trial[],
  samples: Sample[],
  smoke?: Assessment & { output: Output },
) {
  if (
    !plan.length ||
    samples.length !== plan.length ||
    plan.some(
      ({ name, round }, i) =>
        samples[i].name !== name ||
        samples[i].round !== round ||
        samples[i].device !== plan[i].device ||
        samples[i].threads !== plan[i].threads ||
        samples[i].mode !== samples[0].mode,
    )
  )
    throw new Error('Incomplete matrix')
  const control = samples.find((s) => s.round === 1 && s.name === 'cpu-4')
  if (!control) throw new Error('Missing CPU control')
  const mode = control.mode
  for (const sample of samples) {
    const t = sample.times
    if (!Number.isFinite(t.recognition) || t.recognition <= 0)
      throw new Error('Invalid recognition timing')
    if (sample.mode === 'full') {
      const { recognition, alignment, diarization, total } = sample.times
      if (
        ![alignment, diarization, total].every((v) => Number.isFinite(v) && v > 0) ||
        total + 0.001 < recognition + alignment + diarization
      )
        throw new Error('Invalid full analysis timing')
    }
  }
  const comparisons = samples.map((sample) => ({
    round: sample.round,
    name: sample.name,
    ...(control.mode === 'full' && sample.mode === 'full'
      ? compare(control.output, sample.output)
      : compareTranscript(control.output, sample.output)),
  }))
  const summary = plan
    .filter((t) => t.round === 0)
    .map(({ name }) => {
      const measured = samples.filter((s) => s.name === name && s.round > 0)
      const timing = (key: keyof Times) =>
        stats(
          measured.map((s) => {
            if (key === 'recognition') return s.times.recognition
            if (s.mode === 'full') return s.times[key]
            throw new Error(`Missing ${key} timing`)
          }),
        )
      return {
        name,
        observed: measured[0].observed,
        recognition: timing('recognition'),
        ...(mode === 'full'
          ? {
              alignment: timing('alignment'),
              diarization: timing('diarization'),
              total: timing('total'),
            }
          : {}),
        textChanges: comparisons.filter((c) => c.name === name && c.round > 0 && !c.sameText)
          .length,
      }
    })
  const format = ({ min, median, max }: ReturnType<typeof stats>) =>
    `${median.toFixed(1)} [${min.toFixed(1)}, ${max.toFixed(1)}]`
  const table = [
    `Mode: ${mode}. Milliseconds: median [min, max], excluding round 0. Text compared to cpu-4 round 1.`,
    [
      'Configuration',
      'Device',
      'Recognition',
      ...(mode === 'full' ? ['Alignment', 'Diarization', 'Total'] : []),
      'Changed texts',
    ].join(' | '),
    ...summary.map((row) =>
      [
        row.name,
        row.observed,
        format(row.recognition),
        ...(row.alignment && row.diarization && row.total
          ? [format(row.alignment), format(row.diarization), format(row.total)]
          : []),
        row.textChanges,
      ].join(' | '),
    ),
  ].join('\n')
  if (control.mode === 'full') {
    const { text, ...quality } = orderingReport(
      samples.filter((s) => s.mode === 'full'),
      control,
      smoke,
    )
    return { mode, comparisons, summary, table: `${table}\n${text}`, ...quality }
  }
  return { mode, comparisons, summary, table }
}
