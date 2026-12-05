import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import {
  CLIP_FADE_MAX_SECONDS,
  CLIP_FADE_MIN_SECONDS,
  CLIP_FADE_STEP_SECONDS,
  type ClipFade,
} from '@shared/ClipFades'
import {
  CLIP_FADE_CURVES,
  clipFadeGain,
  type ClipFadeCurve,
  type ClipFadeDirection,
} from '@shared/audio/ClipFadeCurve'
import type { Track } from '@shared/ProjectTypes'
import { useTranslation } from '../../i18n/useTranslation'
import { trackPresentationColor } from '../../themes/trackColors'
import { Button } from '../ui/Button'
import { useAnchoredPopover } from './UseAnchoredPopover'

const durationBounds = {
  min: CLIP_FADE_MIN_SECONDS,
  max: CLIP_FADE_MAX_SECONDS,
  step: CLIP_FADE_STEP_SECONDS,
}

const curveLabels = {
  linear: 'clipFades.linear',
  s: 'clipFades.sCurve',
  'slow-start': 'clipFades.slowStart',
  'slow-finish': 'clipFades.slowFinish',
} as const

function curvePreview(curve: ClipFadeCurve, direction: ClipFadeDirection) {
  return Array.from({ length: 25 }, (_, index) => {
    const position = index / 24
    const progress = direction === 'in' ? position : 1 - position
    return `${index === 0 ? 'M' : 'L'}${2 + position * 32},${18 - 16 * clipFadeGain(progress, curve, direction)}`
  }).join(' ')
}

function revealFocusedField(body: HTMLElement) {
  const field = document.activeElement
  if (!(field instanceof HTMLElement) || !body.contains(field)) return
  // Include the app's outline and outline offset, not just the field's border box.
  const focusMargin = 5
  const bounds = body.getBoundingClientRect()
  const fieldBounds = field.getBoundingClientRect()
  const above = fieldBounds.top - bounds.top - focusMargin
  const below = fieldBounds.bottom - bounds.bottom + focusMargin
  if (above < 0) body.scrollTop += above
  else if (below > 0) body.scrollTop += below
}

export function ClipFadePopover({
  anchor,
  track,
  x,
  direction,
  fade,
  onDraft,
  onDismiss,
  onMissing,
  onApply,
}: {
  anchor: RefObject<HTMLElement | null>
  track: Track
  x: number
  direction: ClipFadeDirection
  fade: ClipFade
  onDraft(fade: ClipFade): void
  onDismiss(restoreFocus?: boolean): void
  onMissing(): void
  onApply(): void
}) {
  const { t } = useTranslation()
  const form = useRef<HTMLFormElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [durationText, setDurationText] = useState(String(fade.durationSeconds))
  const above = useMemo(() => ({ x }), [x])
  const position = useAnchoredPopover(anchor, form, onMissing, false, above)
  const title = t(direction === 'in' ? 'clipFades.fadeIn' : 'clipFades.fadeOut')

  useLayoutEffect(() => {
    const firstField =
      form.current?.querySelector<HTMLInputElement>('input[type="number"]:enabled') ??
      form.current?.querySelector<HTMLInputElement>('input[type="checkbox"]')
    firstField?.focus({ preventScroll: true })
  }, [])
  // The viewport can shrink while focus stays on the same field.
  useLayoutEffect(() => {
    if (body.current) revealFocusedField(body.current)
  }, [position.maxHeight])
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!form.current?.contains(event.target as Node)) onDismiss(false)
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [onDismiss])

  return createPortal(
    <form
      ref={form}
      role="dialog"
      aria-label={title}
      className="crossfade-popover clip-fade-popover"
      style={
        {
          position: 'fixed',
          ...position,
          '--clip-fade-anchor': `${x - position.left}px`,
        } as CSSProperties
      }
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') {
          event.preventDefault()
          onDismiss()
        }
        if (event.key === 'Tab') {
          const controls = event.currentTarget.querySelectorAll<HTMLElement>(
            'button:enabled, input:enabled, select:enabled',
          )
          const first = controls[0]
          const last = controls[controls.length - 1]
          const from = event.shiftKey ? first : last
          const to = event.shiftKey ? last : first
          if (event.target === from) {
            event.preventDefault()
            to?.focus({ preventScroll: true })
          }
        }
      }}
      onSubmit={(event) => {
        event.preventDefault()
        onApply()
      }}
    >
      <div
        className="clip-fade-popover-body"
        ref={body}
        onFocus={(event) => revealFocusedField(event.currentTarget)}
      >
        <div className="clip-fade-popover-heading">
          <div>
            <strong>{title}</strong>
            <p title={track.name}>{track.name}</p>
          </div>
          <label>
            <input
              type="checkbox"
              checked={fade.enabled}
              onChange={(event) => {
                if (!event.target.checked) setDurationText(String(fade.durationSeconds))
                onDraft({ ...fade, enabled: event.target.checked })
              }}
            />
            {t('clipFades.enabled')}
          </label>
        </div>
        <fieldset disabled={!fade.enabled}>
          <label>
            {t('clipFades.duration')}
            <input
              type="number"
              {...durationBounds}
              required
              value={durationText}
              onChange={(event) => {
                const input = event.currentTarget
                setDurationText(input.value)
                if (input.validity.valid) onDraft({ ...fade, durationSeconds: input.valueAsNumber })
              }}
            />
            <span>{t('clipFades.secondsUnit')}</span>
          </label>
          <input
            type="range"
            aria-label={t('clipFades.adjustDuration')}
            {...durationBounds}
            value={fade.durationSeconds}
            onChange={(event) => {
              setDurationText(event.target.value)
              onDraft({ ...fade, durationSeconds: event.currentTarget.valueAsNumber })
            }}
          />
          <div className="clip-fade-curve">
            <label>
              {t('clipFades.curve')}
              <select
                value={fade.curve}
                onChange={(event) =>
                  onDraft({ ...fade, curve: event.target.value as ClipFadeCurve })
                }
              >
                {CLIP_FADE_CURVES.map((curve) => (
                  <option key={curve} value={curve}>
                    {t(curveLabels[curve])}
                  </option>
                ))}
              </select>
            </label>
            <svg viewBox="0 0 36 20" width="32" height="18" aria-hidden="true">
              <path d="M1 1V19H35" fill="none" stroke="var(--color-border)" />
              <path
                d={curvePreview(fade.curve, direction)}
                fill="none"
                stroke={trackPresentationColor(track.color)}
                strokeWidth="1.6"
              />
            </svg>
          </div>
        </fieldset>
        <p>{t('clipFades.preview')}</p>
      </div>
      <footer className="clip-fade-popover-actions">
        <Button type="button" onClick={() => onDismiss()}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary">
          {t('clipFades.apply')}
        </Button>
      </footer>
    </form>,
    document.body,
  )
}
