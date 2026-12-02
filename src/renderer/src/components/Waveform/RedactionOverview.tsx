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

function paintOverview(
  canvas: HTMLCanvasElement,
  { geometry, width, height, dimmedClips, overlappingClips }: Props,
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
  const stackedClips =
    overlappingClips || geometry.clips.some(({ clip }) => clipOpacity(clip, dimmedClips) < 1)
      ? new Map(
          Array.from(
            canvas.parentElement?.querySelectorAll<HTMLElement>('.waveform-clip') ?? [],
          ).map((element) => [element.dataset.clipId, element]),
        )
      : null
  const canvasBounds = stackedClips ? canvas.getBoundingClientRect() : null
  for (const { clip, bounds, exposed, runs } of geometry.clips) {
    context.save()
    context.globalAlpha = clipOpacity(clip, dimmedClips)
    context.beginPath()
    roundRect(
      context,
      bounds.left + REDACTION_CLIP_BORDER,
      0,
      bounds.right - bounds.left - REDACTION_CLIP_BORDER * 2,
      height,
      REDACTION_CLIP_RADIUS - REDACTION_CLIP_BORDER,
    )
    context.clip()
    context.beginPath()
    for (const span of exposed) context.rect(span.left, 0, span.right - span.left, height)
    context.clip()
    context.fillStyle = fill
    context.strokeStyle = ink
    for (const { left, right } of runs) {
      const span = right - left
      context.beginPath()
      roundRect(context, left, 0, span, height, 4)
      if (span <= 1) {
        context.fillStyle = ink
        context.fill()
        context.fillStyle = fill
      } else {
        context.fill()
        context.beginPath()
        roundRect(context, left + 0.5, 0.5, span - 1, height - 1, 3.5)
        context.stroke()
      }
    }
    // A dimmed or overlapping clip retains its stacking context, so its
    // controls cannot be raised through the shared canvas with z-index.
    if (canvasBounds && (overlappingClips || clipOpacity(clip, dimmedClips) < 1)) {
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
    const dismiss = () => {
      if (!currentRun.current) return
      currentRun.current = null
      if (tooltipRef.current) tooltipRef.current.style.visibility = 'hidden'
      setHover(null)
    }
    dismiss()
    const paint = () =>
      paintOverview(canvas, { geometry, scrollLeft, width, height, dimmedClips, overlappingClips })
    paint()
    const theme = new MutationObserver(paint)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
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
      {hover &&
        geometry.clips.flatMap(({ clip, bounds, exposed, runs }) =>
          !runs.includes(hover.run)
            ? []
            : exposed.flatMap(({ left, right }) => {
                const start = Math.max(left, hover.run.left)
                const end = Math.min(right, hover.run.right)
                if (end <= start) return []
                return (
                  <div
                    aria-hidden="true"
                    className="redaction-overview-highlight"
                    key={`${clip.id}:${left}`}
                    style={
                      {
                        left: scrollLeft + start,
                        top: OVERVIEW_BAND_INSET,
                        width: end - start,
                        height,
                        borderRadius: Math.min(4, (end - start) / 2),
                        clipPath: `inset(0 ${end - bounds.right + REDACTION_CLIP_BORDER}px 0 ${bounds.left + REDACTION_CLIP_BORDER - start}px round ${REDACTION_CLIP_RADIUS - REDACTION_CLIP_BORDER}px)`,
                        '--redaction-highlight-opacity': clipOpacity(clip, dimmedClips),
                      } as React.CSSProperties
                    }
                  />
                )
              }),
        )}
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
