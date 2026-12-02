import type { Clip, ClipRedaction } from '@shared/ProjectTypes'
import { redactionOverlapGroups } from './RedactionOverlap'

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
}

export interface RedactionDetail {
  redactions: ClipRedaction[]
  ids: Set<string>
}

interface OverviewClipPaint {
  clip: Clip
  bounds: PixelSpan
  exposed: PixelSpan[]
  runs: OverviewRun[]
}

export interface OverviewGeometry {
  clips: OverviewClipPaint[]
  byColumn: (OverviewRun | undefined)[]
}

export function redactionDetail(
  clip: Clip,
  scale: number,
  isPinned: (redactionId: string) => boolean,
): RedactionDetail {
  const redactions = (clip.redactions ?? []).filter((redaction) => {
    const start = Math.max(clip.sourceStart, redaction.sourceStart)
    const end = Math.min(clip.sourceEnd, redaction.sourceEnd)
    if (end <= start) return false
    if (isPinned(redaction.id)) return true
    const width = (end - start) * scale
    if (width < DETAIL_WIDTH) return false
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
    end = clip.outputStart + (clip.sourceEnd - clip.sourceStart)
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
    const right = left + (clip.sourceEnd - clip.sourceStart) * scale
    return right <= 0 || left >= width ? [] : [{ clip, bounds: { left, right } }]
  })
  const clipPaint: OverviewClipPaint[] = []
  const columns = new Uint8Array(Math.ceil(width))
  const byColumn: OverviewGeometry['byColumn'] = new Array(columns.length)

  function visit(
    paint: OverviewClipPaint,
    contribute: (fragment: PixelSpan, firstFragment: boolean) => void,
  ) {
    const { clip, exposed, bounds } = paint
    const detail = details.get(clip.id)
    for (const redaction of clip.redactions ?? []) {
      if (detail?.ids.has(redaction.id)) continue
      const left =
        bounds.left + (Math.max(clip.sourceStart, redaction.sourceStart) - clip.sourceStart) * scale
      const right =
        bounds.left + (Math.min(clip.sourceEnd, redaction.sourceEnd) - clip.sourceStart) * scale
      let firstFragment = true
      for (const span of exposed) {
        const fragmentLeft = Math.max(left, span.left)
        const fragmentRight = Math.min(right, span.right)
        if (fragmentRight <= fragmentLeft) continue
        contribute({ left: fragmentLeft, right: fragmentRight }, firstFragment)
        firstFragment = false
      }
    }
  }

  for (const [index, { clip, bounds }] of visible.entries()) {
    if (!clip.redactions?.length || details.get(clip.id)?.ids.size === clip.redactions.length)
      continue
    const inset = {
      left: Math.max(0, bounds.left + REDACTION_CLIP_BORDER),
      right: Math.min(width, bounds.right - REDACTION_CLIP_BORDER),
    }
    if (inset.right <= inset.left) continue
    let exposed = [inset]
    if (overlappingClips) {
      for (let front = index + 1; front < visible.length && exposed.length; front++)
        exposed = subtract(exposed, visible[front].bounds)
    }
    if (!exposed.length) continue
    const paint = { clip, bounds, exposed, runs: [] }
    clipPaint.push(paint)
    visit(paint, ({ left, right }) => columns.fill(1, Math.floor(left), Math.ceil(right)))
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
  for (const paint of clipPaint) {
    const runs = new Set<OverviewRun>()
    visit(paint, ({ left, right }, firstFragment) => {
      if (firstFragment) ordinal++
      for (let column = Math.floor(left); column < Math.ceil(right);) {
        const run = byColumn[column]!
        runs.add(run)
        if (lastContributor.get(run) !== ordinal) {
          lastContributor.set(run, ordinal)
          run.count++
        }
        column = Math.ceil(run.right)
      }
    })
    paint.runs = [...runs]
  }
  return { clips: clipPaint.filter((clip) => clip.runs.length), byColumn }
}
