import { Button } from '../ui/Button'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { Track } from '@shared/ProjectTypes'
import { useTranslation } from '../../i18n/useTranslation'
import { trackPresentationColor } from '../../themes/trackColors'
import { useAnchoredPopover } from './UseAnchoredPopover'
import { getMixRangeState } from './MixRangeState'
import type { MixEditResult } from './MixEditResult'

export function SourceOverridePopover({
  anchor,
  track,
  tracks,
  trackColors,
  start,
  end,
  duration,
  onRangeChange,
  onApply,
  onRestore,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  track: Track
  tracks: Track[]
  trackColors?: ReadonlyMap<string, string>
  start: number
  end: number
  duration: number
  onRangeChange(start: number, end: number): void
  onApply(ids: string[], start: number, end: number): MixEditResult
  onRestore(start: number, end: number): MixEditResult
  onClose(): void
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const position = useAnchoredPopover(anchor, ref, onClose, true)
  const [bounds, setBounds] = useState({ start: start.toFixed(2), end: end.toFixed(2) })
  const left = bounds.start === start.toFixed(2) ? start : Number(bounds.start),
    right = bounds.end === end.toFixed(2) ? end : Number(bounds.end)
  const valid =
    bounds.start.trim() !== '' &&
    bounds.end.trim() !== '' &&
    Number.isFinite(left) &&
    Number.isFinite(right) &&
    left >= 0 &&
    right <= duration &&
    right > left
  const state = getMixRangeState(track, left, right)
  // A user choice stays a draft while adjusting bounds; before choosing, show the actual range state.
  const [chosen, setChosen] = useState<string[] | null>(null)
  const draft = chosen ?? state.ids
  const [failure, setFailure] = useState<Exclude<MixEditResult, true> | null>(null)
  const finish = (result: MixEditResult) => {
    if (result === true) onClose()
    else setFailure(result)
  }
  useEffect(() => {
    setBounds({ start: start.toFixed(2), end: end.toFixed(2) })
  }, [start, end])
  useEffect(() => {
    ref.current?.querySelector('input')?.focus({ preventScroll: true })
    const outside = (event: PointerEvent) => {
      const target = event.target as HTMLElement
      if (target.closest?.('[data-range-handle]')) return
      if (!ref.current?.contains(target) && !anchor.current?.contains(target)) onClose()
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [anchor, onClose])
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={t('waveform.replaceAudio')}
      className="crossfade-popover source-override-popover"
      style={{ position: 'fixed', ...position }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
        }
      }}
    >
      <strong>{t('waveform.mixChooseSources')}</strong>
      <p>{t('waveform.mixMasterName', { name: track.name })}</p>
      <div className="mix-range-inputs">
        {(['start', 'end'] as const).map((edge) => (
          <label key={edge}>
            {t(edge === 'start' ? 'waveform.mixRangeStart' : 'waveform.mixRangeEnd')}
            <input
              type="number"
              min={0}
              max={duration}
              step={0.01}
              value={bounds[edge]}
              onChange={(event) => {
                setBounds({ ...bounds, [edge]: event.target.value })
                setFailure(null)
              }}
              onBlur={() => {
                if (valid) onRangeChange(left, right)
              }}
            />
          </label>
        ))}
      </div>
      {!valid && <p role="alert">{t('waveform.mixRangeInvalid')}</p>}
      {state.kind === 'mixed' && (
        <p className="mix-warning" role="status">
          {t('waveform.mixMixed')}
        </p>
      )}
      <p>{t('waveform.mixMultiChoice')}</p>
      <div className="mix-source-list">
        {tracks
          .filter((item) => track.mixLink?.stemTrackIds.includes(item.id))
          .map((item) => (
            <label key={item.id} data-checked={draft.includes(item.id)}>
              <input
                type="checkbox"
                aria-label={item.name}
                checked={draft.includes(item.id)}
                onChange={(event) => {
                  setChosen(
                    event.target.checked
                      ? [...draft, item.id]
                      : draft.filter((id) => id !== item.id),
                  )
                  setFailure(null)
                }}
              />
              <i
                style={{
                  background: trackColors?.get(item.id) ?? trackPresentationColor(item.color),
                }}
              />
              <span>{item.name}</span>
              <small>{t('waveform.mixIndependent')}</small>
            </label>
          ))}
      </div>
      <p>
        {draft.length
          ? t('waveform.mixChoiceSummary', {
              names: draft.map((id) => tracks.find((item) => item.id === id)?.name).join(' + '),
            })
          : t('waveform.mixChooseHint')}
      </p>
      <p>{t('waveform.mixReplacementHint')}</p>
      {failure !== null && (
        <p role="alert">
          {t(failure === false ? 'waveform.mixCoverageFailed' : `clipProtection.${failure}`)}
        </p>
      )}
      <div className="mix-dialog-actions">
        <Button
          disabled={!valid || !state.hasReplacement}
          onClick={() => finish(onRestore(left, right))}
        >
          {t('waveform.restoreMix')}
        </Button>
        <Button onClick={onClose}>{t('waveform.mixCancel')}</Button>
        <Button
          variant="primary"
          disabled={!valid || !draft.length}
          onClick={() => finish(onApply(draft, left, right))}
        >
          {t('waveform.mixApplyReplacement')}
        </Button>
      </div>
    </div>,
    document.body,
  )
}
