import { z } from 'zod'
import { isAbsolute } from 'node:path'

const path = z.string().refine(isAbsolute, 'Expected absolute path')
export const Settings = z
  .object({
    audio: path,
    language: z.enum(['en', 'zh']),
    model: path,
    alignment: path,
    diarization: path,
    cpu: path,
    vulkan: path,
    python: path,
    worker: path,
    nltk: path,
    ffprobe: path,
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
export type Settings = z.infer<typeof Settings>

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
export type Output = {
  text: string
  segments: (Interval & { text: string })[]
  units: (Interval & { granularity: string; text: string })[]
  turns: (Interval & { speakerLabel: string })[]
}
export type Times = Record<'recognition' | 'alignment' | 'diarization' | 'total', number>
export type Sample = Trial & { times: Times; output: Output; observed: string }

export function validateIntervals(name: string, intervals: Interval[], duration: number) {
  if (
    !intervals.length ||
    intervals.some(
      ({ sourceStart, sourceEnd }, i) =>
        !(
          sourceStart >= 0 &&
          sourceStart < sourceEnd &&
          sourceEnd <= duration &&
          (i === 0 || sourceStart >= intervals[i - 1].sourceStart)
        ),
    )
  )
    throw new Error(`Empty, unordered or out-of-bounds ${name}`)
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

export function compare(control: Output, actual: Output) {
  return {
    sameText: control.text === actual.text,
    changedText: control.text === actual.text ? null : { before: control.text, after: actual.text },
    segments: actual.segments.length,
    segmentChanges: differences(control.segments, actual.segments),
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

export function summarize(plan: Trial[], samples: Sample[]) {
  if (
    !plan.length ||
    samples.length !== plan.length ||
    plan.some(({ name, round }, i) => samples[i].name !== name || samples[i].round !== round)
  )
    throw new Error('Incomplete matrix')
  const control = samples.find((s) => s.round === 1 && s.name === 'cpu-4')
  if (!control) throw new Error('Missing CPU control')
  const comparisons = samples.map(({ round, name, output }) => ({
    round,
    name,
    ...compare(control.output, output),
  }))
  const summary = plan
    .filter((t) => t.round === 0)
    .map(({ name }) => {
      const measured = samples.filter((s) => s.name === name && s.round > 0)
      const timing = (key: keyof Times) => stats(measured.map((s) => s.times[key]))
      return {
        name,
        observed: measured[0].observed,
        recognition: timing('recognition'),
        alignment: timing('alignment'),
        diarization: timing('diarization'),
        total: timing('total'),
        textChanges: comparisons.filter((c) => c.name === name && c.round > 0 && !c.sameText)
          .length,
      }
    })
  const format = ({ min, median, max }: ReturnType<typeof stats>) =>
    `${median.toFixed(1)} [${min.toFixed(1)}, ${max.toFixed(1)}]`
  const table = [
    'Milliseconds: median [min, max], excluding round 0. Text compared to cpu-4 round 1.',
    'Configuration | Device | Recognition | Alignment | Diarization | Total | Changed texts',
    ...summary.map((row) =>
      [
        row.name,
        row.observed,
        format(row.recognition),
        format(row.alignment),
        format(row.diarization),
        format(row.total),
        row.textChanges,
      ].join(' | '),
    ),
  ].join('\n')
  return { comparisons, summary, table }
}
