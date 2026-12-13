import { useEffect, useCallback, useRef, useState } from 'react'
import { useTranslation } from '../../i18n/useTranslation'
import { AudioChoiceMenuRow } from '../ui/AudioChoiceMenuRow'
import { Icon } from '../ui/Icon'
import { openWithArrow } from '../ui/MenuTrigger'
import { TrackControlPopover } from './TrackControlPopover'

export function TrackEffectsMenu({
  openRequest,
  active,
  normalized,
  onToggleNormalize,
}: {
  openRequest?: object
  active: boolean
  normalized: boolean
  onToggleNormalize(): void
}) {
  const { t } = useTranslation()
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (openRequest) setOpen(true)
  }, [openRequest])
  const close = useCallback(() => setOpen(false), [])
  return (
    <>
      <button
        ref={anchor}
        className="track-effects-trigger"
        aria-pressed={active}
        aria-expanded={open}
        aria-haspopup="menu"
        onKeyDown={(e) => openWithArrow(e, () => setOpen(true))}
        onClick={() => setOpen(!open)}
      >
        <span className="track-effects-symbol" aria-hidden="true">
          fx
        </span>
        <span className="track-effects-label">
          <span>{t('waveform.effects')}</span>
          <Icon name="chevron" size={10} />
        </span>
      </button>
      {open && (
        <TrackControlPopover
          anchor={anchor}
          label={t('waveform.effects')}
          role="menu"
          onClose={close}
        >
          <button
            className="track-effect-item"
            role="menuitemcheckbox"
            aria-checked={normalized}
            onClick={onToggleNormalize}
          >
            <AudioChoiceMenuRow
              icon="activity"
              label={t('waveform.normalize')}
              selected={normalized}
            />
          </button>
        </TrackControlPopover>
      )}
    </>
  )
}
