import { useLayoutEffect, useMemo, useRef } from 'react'
import type { Track } from '@shared/ProjectTypes'
import { pauses, rate } from '@shared/ClipTime'
import { useTranslation } from '../../i18n/useTranslation'
import type { DelayEditor } from './UseDelayEditor'
import { REDACTION_CLIP_INSET } from './RedactionOverviewGeometry'

export function DelayLayer({
  track,
  editor,
  scale,
  viewport,
  onDrag,
}: {
  track: Track
  editor: DelayEditor
  scale: number
  viewport: { scrollLeft: number; width: number }
  onDrag: () => void
}) {
  const { t } = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null)
  const activeId = editor.active?.id
  const { marks, items } = useMemo(() => {
    const marks: { left: number; width: number; frames: number }[] = []
    const items = track.clips.flatMap((clip) => {
      const details = []
      for (const gap of pauses(clip)) {
        const left = (gap.start / rate) * scale,
          width = (gap.frames / rate) * scale
        const active = gap.id === activeId
        if (
          !active &&
          (left + width < viewport.scrollLeft || left > viewport.scrollLeft + viewport.width)
        )
          continue
        if (width < 24 && !active) marks.push({ left, width, frames: gap.frames })
        else
          details.push({
            clip,
            gap,
            left,
            width,
            active,
            label: `+${(gap.frames / rate).toFixed(2)} s`,
          })
      }
      return details
    })
    return { marks, items }
  }, [track, scale, viewport, activeId])
  useLayoutEffect(() => {
    const node = canvas.current
    const lane = node?.parentElement
    const ctx = node?.getContext('2d')
    if (!node || !lane || !ctx) return
    node.width = Math.ceil(viewport.width)
    ctx.fillStyle = getComputedStyle(node).color
    for (const item of marks)
      ctx.fillRect(item.left - viewport.scrollLeft, 0, Math.max(2, item.width), 1)
    const hover = (event: PointerEvent) => {
      const x = event.clientX - lane.getBoundingClientRect().left
      const hit = marks.find(
        (item) => x >= item.left - 2 && x <= item.left + Math.max(2, item.width),
      )
      if (hit) lane.title = `+${(hit.frames / rate).toFixed(2)} s`
      else lane.removeAttribute('title')
    }
    lane.addEventListener('pointermove', hover)
    return () => {
      lane.removeEventListener('pointermove', hover)
      lane.removeAttribute('title')
    }
  }, [marks, viewport.width, viewport.scrollLeft])
  if (!items.length && !marks.length) return null
  const inset = { top: REDACTION_CLIP_INSET, bottom: REDACTION_CLIP_INSET }
  return (
    <>
      <canvas
        className="delay-overview"
        ref={canvas}
        height={1}
        style={{
          ...inset,
          left: viewport.scrollLeft,
          width: Math.ceil(viewport.width),
          height: `calc(100% - ${2 * REDACTION_CLIP_INSET}px)`,
        }}
      />
      {items.map(({ clip, gap, left, width, active, label }) => (
        <div
          key={`${clip.id}:${gap.id}`}
          data-delay-editor
          data-delay-id={gap.id}
          data-timeline-start={gap.start / rate}
          data-timeline-end={gap.end / rate}
          className="delay-region"
          data-active={active}
          style={{ left, width: Math.max(3, width), ...inset }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            aria-label={`${t('waveform.delay')} ${label}`}
            title={label}
            onPointerDown={(e) => editor.begin(e, clip, gap, 'body', scale, onDrag)}
            onClick={(e) => {
              if (!e.detail) editor.select(clip, gap)
            }}
          >
            {width >= 24 && (
              <svg
                width="18"
                height="18"
                viewBox="0 0 20 20"
                stroke="currentColor"
                strokeWidth="1.6"
                fill="none"
                strokeLinecap="round"
              >
                <circle cx="10" cy="10" r="8" />
                <path d="M10 5v5l3 2" />
              </svg>
            )}
            {width >= 58 && <span>{label}</span>}
          </button>
          {active &&
            (['left', 'right'] as const).map((edge) => (
              <button
                key={edge}
                className={`delay-edge ${edge}`}
                aria-label={t(edge === 'left' ? 'waveform.delayStart' : 'waveform.delayEnd')}
                onPointerDown={(e) => editor.begin(e, clip, gap, edge, scale, onDrag)}
              />
            ))}
        </div>
      ))}
    </>
  )
}
