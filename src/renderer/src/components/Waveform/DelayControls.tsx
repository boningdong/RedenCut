import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { frame, rate } from '@shared/ClipTime'
import { beginDelay } from '../../domain/DelayEdit'
import { useTranslation } from '../../i18n/useTranslation'
import { useTimelineStore } from '../../stores/TimelineStore'
import { usePlaybackStore } from '../../stores/PlaybackStore'
import type { DelayEditor } from './UseDelayEditor'
import './Delay.css'

export function DelayControls({ editor, disabled }: { editor: DelayEditor; disabled: boolean }) {
  const { t } = useTranslation()
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const tracks = useTimelineStore((s) => s.tracks)
  const selected = useTimelineStore((s) => s.selectedTrackId)
  const preferred = useTimelineStore((s) => s.selectedClipId)
  const eligible = usePlaybackStore(
    (s) => !!beginDelay(tracks, selected, preferred, frame(s.currentTime), 1, ''),
  )
  const { active, update, valid, blocker } = editor
  useLayoutEffect(() => {
    if (!panel.current || !button.current) return
    const node = panel.current
    const place = () => {
      const rect = button.current!.getBoundingClientRect()
      node.style.left = `${Math.max(6, Math.min(innerWidth - node.offsetWidth - 6, rect.x + rect.width / 2 - node.offsetWidth / 2))}px`
      node.style.top = `${Math.max(4, rect.top - node.offsetHeight - 8)}px`
    }
    place()
    if (!active?.previous) node.querySelector('input')?.select()
    const observer = new ResizeObserver(place)
    observer.observe(node)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [active?.id, active?.previous])
  const label = t('waveform.delay')
  return (
    <>
      <button
        ref={button}
        type="button"
        data-delay-editor
        data-insert-delay
        aria-label={label}
        title={`${label} (I)`}
        aria-pressed={!!active}
        disabled={disabled || !eligible}
        onClick={active ? editor.cancel : editor.open}
      >
        <svg
          width="17"
          height="17"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2 3v14M18 3v14M5 10h10M8 7l-3 3 3 3m4-6 3 3-3 3" />
        </svg>
      </button>
      {active &&
        createPortal(
          <div
            ref={panel}
            data-delay-editor
            className="delay-panel"
            role="dialog"
            aria-label={label}
          >
            <select
              aria-label={t('waveform.delayScope')}
              value={active.all ? 'all' : 'one'}
              disabled={!!active.previous}
              onChange={(e) => update({ ...active, all: e.target.value === 'all' })}
            >
              <option value="one">{t('waveform.selectedTrack')}</option>
              <option value="all">{t('waveform.allTracks')}</option>
            </select>
            <div className="delay-field">
              <button
                onClick={() => update({ ...active, frames: Math.max(1, active.frames - 4800) })}
              >
                −
              </button>
              <input
                aria-label={t('waveform.delayDuration')}
                inputMode="decimal"
                value={editor.text}
                aria-invalid={!valid}
                onChange={(e) => {
                  const value = e.target.value
                  update(
                    { ...active, frames: /^\d*\.?\d+$/.test(value) ? frame(Number(value)) : 0 },
                    value,
                  )
                }}
              />{' '}
              s
              <button onClick={() => update({ ...active, frames: active.frames + 4800 })}>+</button>
            </div>
            <button disabled={!valid} onClick={editor.preview}>
              ▶ {t('waveform.delayPreview')}
            </button>
            {active.previous && (
              <button onClick={() => editor.commit(active, true)}>
                {t('waveform.delayRemove')}
              </button>
            )}
            <button onClick={editor.cancel}>{t('waveform.delayCancel')}</button>
            <button className="delay-apply" disabled={!valid} onClick={() => editor.commit()}>
              {active.previous ? t('waveform.delayApply') : label}
            </button>
            {!active.previous && (
              <div className="delay-presets">
                {[0.25, 0.5, 1, 2].map((n) => (
                  <button
                    key={n}
                    aria-pressed={active.frames === n * rate}
                    onClick={() => update({ ...active, frames: n * rate })}
                  >
                    {n} s
                  </button>
                ))}
              </div>
            )}
            {!valid && (
              <span role="alert">
                {blocker
                  ? t('waveform.delayLocked', {
                      name: `${tracks.find((track) => track.id === blocker.trackId)?.name} · ${blocker.outputStart.toFixed(2)} s (${blocker.id})`,
                    })
                  : t('waveform.delayInvalid')}
              </span>
            )}
          </div>,
          document.body,
        )}
    </>
  )
}

export function DelayFlag({
  start,
  scale,
  right,
}: {
  start: number
  scale: number
  right: number
}) {
  const { t } = useTranslation()
  const time = Math.round((start / rate) * 100) / 100
  const left = (start / rate) * scale
  return (
    <div
      className="delay-flag"
      style={{ left, transform: left + 155 > right ? 'translateX(-100%)' : undefined }}
    >
      {t('waveform.delayAt')}{' '}
      <strong>
        {Math.floor(time / 60)}:{(time % 60).toFixed(2).padStart(5, '0')}
      </strong>
    </div>
  )
}
