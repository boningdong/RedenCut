import { useEffect, useRef, type RefObject } from 'react'
import { useTranslation } from '../../i18n/useTranslation'

/** The horizontal pan control stays outside the vertically scrolling track list. */
export function TimelineScrollbar({
  viewport,
  contentWidth,
  viewportWidth,
  headerWidth,
  onManualPan,
}: {
  viewport: RefObject<HTMLDivElement | null>
  contentWidth: number
  viewportWidth: number
  headerWidth: number
  onManualPan?(): void
}) {
  const { t } = useTranslation()
  const scrollbar = useRef<HTMLDivElement>(null)
  const mirroredLeft = useRef<number | null>(null)
  useEffect(() => {
    const element = viewport.current
    const sync = () => {
      if (!scrollbar.current || !element || scrollbar.current.scrollLeft === element.scrollLeft)
        return
      scrollbar.current.scrollLeft = element.scrollLeft
      mirroredLeft.current = scrollbar.current.scrollLeft
    }
    sync()
    element?.addEventListener('scroll', sync)
    return () => element?.removeEventListener('scroll', sync)
  }, [viewport, contentWidth, viewportWidth])
  return (
    <div className="audio-pan-rail">
      <div
        ref={scrollbar}
        className="audio-horizontal-scrollbar"
        role="region"
        aria-label={t('waveform.timelinePan')}
        tabIndex={0}
        style={{
          marginLeft: headerWidth,
          width: viewportWidth,
          maxWidth: `calc(100% - ${headerWidth}px)`,
        }}
        onKeyDown={(event) => {
          if (
            !event.metaKey &&
            !event.ctrlKey &&
            [
              'ArrowLeft',
              'ArrowRight',
              'ArrowUp',
              'ArrowDown',
              'Home',
              'End',
              'PageUp',
              'PageDown',
              ' ',
            ].includes(event.key)
          ) {
            event.stopPropagation()
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) onManualPan?.()
            // Chromium's native Home/End apply to the vertical axis, even on this horizontal rail.
            if (event.key === 'Home' || event.key === 'End') {
              event.preventDefault()
              const rail = event.currentTarget
              const left =
                event.key === 'Home' ? 0 : Math.max(0, rail.scrollWidth - rail.clientWidth)
              mirroredLeft.current = null
              rail.scrollLeft = left
              if (viewport.current) viewport.current.scrollLeft = left
            }
          }
        }}
        onScroll={(event) => {
          const element = viewport.current
          const left = event.currentTarget.scrollLeft
          const mirrored = mirroredLeft.current
          mirroredLeft.current = null
          // A delayed event from mirroring must not stop Follow or overwrite a newer viewport move.
          if (!element || left === mirrored || left === element.scrollLeft) return
          onManualPan?.()
          element.scrollLeft = left
        }}
      >
        <div style={{ width: contentWidth, height: 1 }} />
      </div>
    </div>
  )
}
