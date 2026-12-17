import { useTranslation } from '../../i18n/useTranslation'
import { useLocaleStore } from '../../stores/locale.store'
import { useResourcesStore } from '../../stores/resources.store'
import { aggregateResource, resourcesBusy } from '../speech-resources/resourcePresentation'
import { SpeechResourcesPanel } from '../speech-resources/SpeechResourcesPanel'
import { Icon } from '../ui/Icon'
import { SetupProgress } from './SetupProgress'
export function PreparationStep({
  onContinue,
  onSkip,
}: {
  onContinue: () => void
  onSkip: () => void
}) {
  const { t } = useTranslation()
  const prefs = useLocaleStore()
  const store = useResourcesStore()
  const development = store.snapshot?.development
  const checking =
    store.reading ||
    (!store.error &&
      (!store.snapshot ||
        !!development?.checking?.length ||
        development?.diarization?.status === 'checking' ||
        store.snapshot.resources.some((row) => row.status === 'verifying')))
  const runtimeReady = !development || development.ready
  const audioReady = !development || (development.ffmpeg && development.ffprobe)
  const complete =
    (!prefs.textEditingEnabled && audioReady) ||
    (runtimeReady &&
      store.snapshot?.baseReady &&
      (!prefs.speakerRecognitionEnabled ||
        aggregateResource(store.snapshot, 'diarization').status === 'ready'))
  return (
    <>
      <div className="row">
        <SetupProgress step="prepare" />
        <div className="spacer" />
        <button className="icon" autoFocus onClick={onSkip} aria-label={t('common.close')}>
          <Icon name="close" />
        </button>
      </div>
      <h2>{t('settings.prepareTitle')}</h2>
      <p className="lead">{t('settings.prepareLead')}</p>
      <div className="setup-scroll">
        <SpeechResourcesPanel />
      </div>
      <div className="resource-actions">
        <button onClick={onSkip}>{t('settings.skip')}</button>
        {checking && (
          <span className="checking" role="status" aria-live="polite">
            <i className="loading-spinner" aria-hidden="true" />
            {t('settings.checkingComponents')}
          </span>
        )}
        <button
          className="primary"
          disabled={
            !store.snapshot ||
            !complete ||
            checking ||
            resourcesBusy(store.snapshot) ||
            store.pending
          }
          onClick={onContinue}
        >
          {t('settings.continue')}
          <Icon name="arrow" />
        </button>
      </div>
    </>
  )
}
