import { clipFinish, clipLength, atSource } from '@shared/ClipTime'
import type { Clip, ClipRedaction } from '@shared/ProjectTypes'
import { redactionOverlapGroups } from './RedactionOverlap'
import { pendingEdit, isActiveRedaction } from '@shared/ClipRedactions'

const DETAIL_WIDTH = 16
const CYCLE_MIN_WIDTH = 17
const CYCLE_RIGHT_OFFSET = 7
const CYCLE_PADDING_AND_BORDER = 8
const CYCLE_DIGIT_WIDTH = 8
export const REDACTION_CLIP_INSET = 8
export const REDACTION_CLIP_BORDER = 1
export const REDACTION_CLIP_RADIUS = 6

interface PixelSpan {
  left: number
  right: number
}

export interface OverviewRun extends PixelSpan {
  count: number
  pending?: boolean
  inactive?: boolean
}

export interface RedactionDetail {
  redactions: ClipRedaction[]
  ids: Set<string>
}

interface OverviewClipPaint {
  clip: Clip
  paintBounds: PixelSpan
  exposed: PixelSpan[]
  runs: OverviewRun[]
}

interface ClipContribution {
  paint: OverviewClipPaint
  origin: number
  spans: { visible: PixelSpan; exposed: PixelSpan }[]
}

export interface OverviewGeometry {
  clips: OverviewClipPaint[]
  byColumn: (OverviewRun | undefined)[]
}

export function redactionDetail(
  clip: Clip,
  scale: number,
  isPinned: (redactionId: string) => boolean,
  viewport?: { scrollLeft: number; width: number },
): RedactionDetail {
  const redactions = (clip.redactions ?? []).filter((redaction) => {
    const start = Math.max(clip.sourceStart, redaction.sourceStart)
    const end = Math.min(clip.sourceEnd, redaction.sourceEnd)
    if (end <= start) return false
    if (isPinned(redaction.id)) return true
    const width = (end - start) * scale
    if (width < DETAIL_WIDTH) return false
    if (
      viewport &&
      viewport.width > 0 &&
      (atSource(clip, end, true) * scale < viewport.scrollLeft ||
        atSource(clip, start) * scale > viewport.scrollLeft + viewport.width)
    )
      return false
    const count = redactionOverlapGroups(clip).get(redaction.id)?.length ?? 0
    return (
      count < 2 ||
      width >=
        Math.max(
          CYCLE_MIN_WIDTH,
          String(count).length * CYCLE_DIGIT_WIDTH + CYCLE_PADDING_AND_BORDER,
        ) +
          CYCLE_RIGHT_OFFSET +
          2 * REDACTION_CLIP_BORDER
    )
  })
  return { redactions, ids: new Set(redactions.map((redaction) => redaction.id)) }
}

export function clipsOverlap(clips: readonly Clip[]): boolean {
  let end = -Infinity
  for (const clip of [...clips].sort((a, b) => a.outputStart - b.outputStart)) {
    if (clip.outputStart < end) return true
    end = clipFinish(clip)
  }
  return false
}

function subtract(spans: PixelSpan[], cover: PixelSpan): PixelSpan[] {
  return spans.flatMap((span) => {
    if (cover.right <= span.left || cover.left >= span.right) return [span]
    const exposed: PixelSpan[] = []
    if (cover.left > span.left) exposed.push({ left: span.left, right: cover.left })
    if (cover.right < span.right) exposed.push({ left: cover.right, right: span.right })
    return exposed
  })
}

function paintFragment(left: number, right: number, exposed: PixelSpan): PixelSpan {
  const visibleLeft = Math.max(Math.floor(left), exposed.left)
  const visibleRight = Math.min(Math.ceil(right), exposed.right)
  if (visibleRight - visibleLeft >= 0.5) return { left: visibleLeft, right: visibleRight }

  // A fraction of a column at the frame edge can vanish during rasterization.
  // Move it to the nearest complete column inside the same exposed fragment.
  const first = Math.ceil(exposed.left)
  const last = Math.floor(exposed.right) - 1
  if (first > last) return exposed
  const column = Math.max(first, Math.min(last, Math.floor(left)))
  return { left: column, right: column + 1 }
}

export function buildRedactionOverview({
  clips,
  details,
  overlappingClips,
  scale,
  scrollLeft,
  width,
}: {
  clips: readonly Clip[]
  details: ReadonlyMap<string, RedactionDetail>
  overlappingClips: boolean
  scale: number
  scrollLeft: number
  width: number
}): OverviewGeometry {
  const visible = clips.flatMap((clip) => {
    const left = clip.outputStart * scale - scrollLeft
    const right = left + clipLength(clip) * scale
    return right <= 0 || left >= width ? [] : [{ clip, bounds: { left, right } }]
  })
  const contributions: ClipContribution[] = []
  const columns = new Uint8Array(Math.ceil(width))
  const byColumn: OverviewGeometry['byColumn'] = new Array(columns.length)

  function visit(
    { paint: { clip }, origin, spans }: ClipContribution,
    contribute: (fragment: PixelSpan, firstFragment: boolean, edit: ClipRedaction) => void,
  ) {
    const detail = details.get(clip.id)
    for (const redaction of clip.redactions ?? []) {
      if (detail?.ids.has(redaction.id)) continue
      const left =
        origin +
        (atSource(clip, Math.max(clip.sourceStart, redaction.sourceStart)) - clip.outputStart) *
          scale
      const right =
        origin +
        (atSource(clip, Math.min(clip.sourceEnd, redaction.sourceEnd), true) - clip.outputStart) *
          scale
      let firstFragment = true
      for (const { visible, exposed } of spans) {
        const fragmentLeft = Math.max(left, visible.left)
        const fragmentRight = Math.min(right, visible.right)
        if (fragmentRight <= fragmentLeft) continue
        contribute(paintFragment(fragmentLeft, fragmentRight, exposed), firstFragment, redaction)
        firstFragment = false
      }
    }
  }

  for (const [index, { clip, bounds }] of visible.entries()) {
    if (!clip.redactions?.length || details.get(clip.id)?.ids.size === clip.redactions.length)
      continue
    const inset = Math.min(REDACTION_CLIP_BORDER, Math.max(0, (bounds.right - bounds.left - 1) / 2))
    const paintBounds = { left: bounds.left + inset, right: bounds.right - inset }
    let visibleSpans = [{ left: Math.max(0, bounds.left), right: Math.min(width, bounds.right) }]
    if (overlappingClips) {
      for (let front = index + 1; front < visible.length && visibleSpans.length; front++)
        visibleSpans = subtract(visibleSpans, visible[front].bounds)
    }
    const spans = visibleSpans.flatMap((visible) => {
      const exposed = {
        left: Math.max(visible.left, paintBounds.left),
        right: Math.min(visible.right, paintBounds.right),
      }
      return exposed.right > exposed.left ? [{ visible, exposed }] : []
    })
    if (!spans.length) continue
    const contribution: ClipContribution = {
      paint: { clip, paintBounds, exposed: spans.map(({ exposed }) => exposed), runs: [] },
      origin: bounds.left,
      spans,
    }
    contributions.push(contribution)
    visit(contribution, ({ left, right }) => columns.fill(1, Math.floor(left), Math.ceil(right)))
  }

  for (let column = 0; column < columns.length;) {
    if (!columns[column]) {
      column++
      continue
    }
    const left = column
    while (columns[column]) column++
    const run = { left, right: Math.min(column, width), count: 0 }
    byColumn.fill(run, left, column)
  }

  const lastContributor = new Map<OverviewRun, number>()
  let ordinal = 0
  for (const contribution of contributions) {
    const runs = new Set<OverviewRun>()
    visit(contribution, ({ left, right }, firstFragment, edit) => {
      if (firstFragment) ordinal++
      for (let column = Math.floor(left); column < Math.ceil(right);) {
        const run = byColumn[column]!
        const pending = pendingEdit(edit)
        if (pending) {
          run.pending = true
          run.inactive = (run.inactive ?? true) && !isActiveRedaction(edit)
        }
        runs.add(run)
        if (lastContributor.get(run) !== ordinal) {
          lastContributor.set(run, ordinal)
          run.count++
        }
        column = Math.ceil(run.right)
      }
    })
    contribution.paint.runs = [...runs]
  }
  return {
    clips: contributions.map(({ paint }) => paint).filter(({ runs }) => runs.length),
    byColumn,
  }
}
