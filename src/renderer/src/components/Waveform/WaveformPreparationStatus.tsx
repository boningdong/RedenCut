import { Icon } from '../ui/Icon'
import { meterAttributes } from '../ui/TaskFeedback'
import { useTranslation } from '../../i18n/useTranslation'
import type { TrackWaveformDisplay } from './UseTrackWaveformDisplays'

export function WaveformPreparationStatus({
  display,
  onOpenEffects,
}: {
  display: TrackWaveformDisplay
  onOpenEffects: () => void
}) {
  const { t } = useTranslation()
  const { progress, failed } = display
  const percent =
    progress && progress.total > 0
      ? Math.floor(Math.max(0, Math.min(1, progress.completed / progress.total)) * 100)
      : undefined
  const phase = t(
    progress?.phase === 'waveform' ? 'waveform.buildingWaveform' : 'waveform.processingAudio',
  )
  const label = display.autoLevel ? `${t('waveform.normalize')} · ${phase}` : phase
  return (
    <span
      className="waveform-update-status"
      data-failed={failed}
      data-preparation-phase={progress?.phase ?? 'processing'}
    >
      {failed ? (
        <>
          <Icon name="warning" size={14} />
          <span role="alert">
            {display.autoLevel && <strong>{t('waveform.normalize')} · </strong>}
            {t('waveform.failedWaveform')}
          </span>
          {display.autoLevel && (
            <button
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation()
                onOpenEffects()
              }}
            >
              {t('waveform.openEffects')}
            </button>
          )}
        </>
      ) : (
        <>
          <span role="status">{label}</span>
          {percent !== undefined && (
            <span {...meterAttributes(label, percent)}>
              <i
                style={{
                  background: `conic-gradient(var(--color-accent) ${percent}%,var(--color-border) 0)`,
                }}
              />
              {percent}%
            </span>
          )}
        </>
      )}
    </span>
  )
}
