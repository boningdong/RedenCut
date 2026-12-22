import { memo, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Clip } from '@shared/ProjectTypes'
import { useTranslation } from '../../i18n/useTranslation'
import {
  REDACTION_CLIP_BORDER,
  REDACTION_CLIP_INSET,
  REDACTION_CLIP_RADIUS,
  type OverviewGeometry,
  type OverviewRun,
} from './RedactionOverviewGeometry'

interface Props {
  geometry: OverviewGeometry
  scrollLeft: number
  width: number
  height: number
  dimmedClips?: ReadonlySet<string>
  overlappingClips: boolean
}

function roundRect(
  context: CanvasRenderingContext2D,
  left: number,
  top: number,
  width: number,
  height: number,
  radius: number,
) {
  context.roundRect(left, top, width, height, Math.max(0, Math.min(radius, width / 2, height / 2)))
}

function paintRun(
  context: CanvasRenderingContext2D,
  { left, right, pending, inactive }: OverviewRun,
  height: number,
  fill: string,
  ink: string,
) {
  const width = right - left
  if (pending) {
    ink = inactive ? '#159b9066' : '#159b90'
    fill = inactive ? '#159b9022' : '#159b90bb'
  }
  context.beginPath()
  roundRect(context, left, 0, width, height, 4)
  context.fillStyle = width <= 1 ? ink : fill
  context.fill()
  if (width > 1) {
    context.beginPath()
    roundRect(context, left + 0.5, 0.5, width - 1, height - 1, 3.5)
    context.strokeStyle = ink
    context.stroke()
  }
}

function paintOverview(
  canvas: HTMLCanvasElement,
  { geometry, width, height, dimmedClips, overlappingClips }: Props,
  highlight: OverviewRun | null,
  highlightOpacity: number,
) {
  const ratio = window.devicePixelRatio || 1
  const backingWidth = Math.ceil(width * ratio)
  const backingHeight = Math.ceil(height * ratio)
  if (canvas.width !== backingWidth) canvas.width = backingWidth
  if (canvas.height !== backingHeight) canvas.height = backingHeight
  const context = canvas.getContext('2d')
  if (!context) return
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  context.clearRect(0, 0, width, height)
  const palette = getComputedStyle(canvas)
  const fill = palette.getPropertyValue('--redaction-normal-fill').trim()
  const ink = palette.getPropertyValue('--redaction-normal-ink').trim()
  const highlightFill = palette.getPropertyValue('--redaction-highlight-fill').trim()
  const highlightInk = palette.getPropertyValue('--redaction-highlight-ink').trim()
  const stackedClips =
    overlappingClips || geometry.clips.some(({ clip }) => clipOpacity(clip, dimmedClips) < 1)
      ? new Map(
          Array.from(
            canvas.parentElement?.querySelectorAll<HTMLElement>('.waveform-clip') ?? [],
          ).map((element) => [element.dataset.clipId, element]),
        )
      : null
  const canvasBounds = stackedClips ? canvas.getBoundingClientRect() : null
  for (const { clip, paintBounds, exposed, runs } of geometry.clips) {
    const opacity = clipOpacity(clip, dimmedClips)
    context.save()
    context.globalAlpha = opacity
    context.beginPath()
    roundRect(
      context,
      paintBounds.left,
      0,
      paintBounds.right - paintBounds.left,
      height,
      REDACTION_CLIP_RADIUS - REDACTION_CLIP_BORDER,
    )
    context.clip()
    context.beginPath()
    for (const span of exposed) context.rect(span.left, 0, span.right - span.left, height)
    context.clip()
    for (const run of runs) paintRun(context, run, height, fill, ink)
    if (highlight && highlightOpacity > 0 && runs.includes(highlight)) {
      context.globalAlpha = opacity * highlightOpacity
      paintRun(context, highlight, height, highlightFill, highlightInk)
    }
    // A dimmed or overlapping clip retains its stacking context, so its
    // controls cannot be raised through the shared canvas with z-index.
    if (canvasBounds && (overlappingClips || opacity < 1)) {
      const foreground = stackedClips
        ?.get(clip.id)
        ?.querySelectorAll(
          '.clip-redaction, .crossfade-wing, .crossfade-rails, .clip-trim-handle, .mix-replacement-range',
        )
      for (const element of foreground ?? []) {
        const rect = element.getBoundingClientRect()
        context.clearRect(
          rect.left - canvasBounds.left,
          rect.top - canvasBounds.top,
          rect.width,
          rect.height,
        )
      }
    }
    context.restore()
  }
}

function clipOpacity(clip: Clip, dimmedClips: Props['dimmedClips']) {
  return dimmedClips?.has(clip.id) ? 0.28 : clip.muted ? 0.6 : 1
}

interface Hover {
  run: OverviewRun
  left: number
  top: number
  bottom: number
}

export const RedactionOverview = memo(function RedactionOverview({
  geometry,
  scrollLeft,
  width,
  height,
  dimmedClips,
  overlappingClips,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const currentRun = useRef<OverviewRun | null>(null)
  const [hover, setHover] = useState<Hover | null>(null)
  const { t } = useTranslation()

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const lane = canvas?.parentElement
    if (!canvas || !lane) return
    const viewport = lane.closest('.audio-timeline-viewport')
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let highlightFrame: number | undefined
    let highlightOpacity = 0
    const paint = () =>
      paintOverview(
        canvas,
        { geometry, scrollLeft, width, height, dimmedClips, overlappingClips },
        currentRun.current,
        highlightOpacity,
      )
    const stopHighlight = () => {
      if (highlightFrame !== undefined) cancelAnimationFrame(highlightFrame)
      highlightFrame = undefined
    }
    const dismiss = () => {
      if (!currentRun.current) return
      stopHighlight()
      currentRun.current = null
      if (tooltipRef.current) tooltipRef.current.style.visibility = 'hidden'
      setHover(null)
      paint()
    }
    const animateHighlight = () => {
      stopHighlight()
      if (!currentRun.current) return
      if (motion?.matches) {
        highlightOpacity = 1
        paint()
        return
      }
      const start = performance.now()
      highlightOpacity = 0
      paint()
      const tick = (time: number) => {
        const progress = Math.max(0, Math.min(1, (time - start) / 140))
        highlightOpacity = 1 - (1 - progress) ** 3
        paint()
        highlightFrame = progress < 1 ? requestAnimationFrame(tick) : undefined
      }
      highlightFrame = requestAnimationFrame(tick)
    }
    if (currentRun.current) dismiss()
    else paint()
    motion?.addEventListener('change', animateHighlight)
    const theme = new MutationObserver(paint)
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme-palette'],
    })
    let resolution: MediaQueryList | undefined
    const watchResolution = () => {
      resolution?.removeEventListener('change', watchResolution)
      if (typeof window.matchMedia === 'function') {
        resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
        resolution.addEventListener('change', watchResolution)
      }
      dismiss()
      paint()
    }
    if (typeof window.matchMedia === 'function') {
      resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
      resolution.addEventListener('change', watchResolution)
    }
    let previewFrame: number | undefined
    const move = (event: PointerEvent) => {
      if (event.buttons || !(event.target instanceof Element)) {
        if (
          previewFrame === undefined &&
          event.target instanceof Element &&
          event.target.closest('.clip-redaction') &&
          (overlappingClips || geometry.clips.some(({ clip }) => clip.muted))
        ) {
          previewFrame = requestAnimationFrame(() => {
            previewFrame = undefined
            paint()
          })
        }
        dismiss()
        return
      }
      const rect = canvas.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      const run = x >= 0 && x < width && y >= 0 && y < height && geometry.byColumn[Math.floor(x)]
      const clipId = event.target.closest<HTMLElement>('.waveform-clip')?.dataset.clipId
      if (
        !run ||
        !clipId ||
        event.target.closest('button, .clip-redaction, .mix-replacement-range') ||
        !geometry.clips.some(
          ({ clip, exposed, runs }) =>
            clip.id === clipId &&
            runs.includes(run) &&
            exposed.some(({ left, right }) => x >= left && x < right),
        ) ||
        viewport?.scrollLeft !== scrollLeft
      ) {
        dismiss()
        return
      }
      if (currentRun.current === run) return
      currentRun.current = run
      animateHighlight()
      setHover({
        run,
        left: rect.left + (run.left + run.right) / 2,
        top: rect.top,
        bottom: rect.bottom,
      })
    }
    lane.addEventListener('pointermove', move, true)
    lane.addEventListener('pointerleave', dismiss)
    lane.addEventListener('pointerdown', dismiss, true)
    lane.addEventListener('pointercancel', dismiss, true)
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      stopHighlight()
      motion?.removeEventListener('change', animateHighlight)
      if (previewFrame !== undefined) cancelAnimationFrame(previewFrame)
      theme.disconnect()
      resolution?.removeEventListener('change', watchResolution)
      lane.removeEventListener('pointermove', move, true)
      lane.removeEventListener('pointerleave', dismiss)
      lane.removeEventListener('pointerdown', dismiss, true)
      lane.removeEventListener('pointercancel', dismiss, true)
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [geometry, scrollLeft, width, height, dimmedClips, overlappingClips])

  useLayoutEffect(() => {
    const tooltip = tooltipRef.current
    if (!hover || !tooltip) return
    const { width, height } = tooltip.getBoundingClientRect()
    tooltip.style.left = `${Math.max(4, Math.min(hover.left - width / 2, window.innerWidth - width - 4))}px`
    tooltip.style.top = `${hover.top >= height + 8 ? hover.top - height - 4 : Math.min(hover.bottom + 4, window.innerHeight - height - 4)}px`
    tooltip.style.visibility = 'visible'
  }, [hover, t])

  return (
    <>
      <canvas
        aria-hidden="true"
        className="redaction-overview-canvas"
        ref={canvasRef}
        style={{ left: scrollLeft, top: OVERVIEW_BAND_INSET, width, height }}
      />
      {createPortal(
        <div
          ref={tooltipRef}
          aria-hidden="true"
          data-open={!!hover}
          className="redaction-overview-tooltip"
        >
          {hover &&
            (hover.run.count === 1
              ? t('waveform.overviewRedactionSingle')
              : t('waveform.overviewRedactionCount', { count: hover.run.count }))}
        </div>,
        document.body,
      )}
    </>
  )
})

export const OVERVIEW_BAND_INSET = REDACTION_CLIP_INSET + REDACTION_CLIP_BORDER
