import { useTranslation } from '../i18n/useTranslation'
import { useLocaleStore } from '../stores/locale.store'
import { Button } from './ui/Button'

const messages = {
  'skip-onboarding': 'settings.skipFailed',
  'complete-onboarding': 'settings.completeFailed',
  'save-language': 'errors.saveLanguage',
  'save-theme': 'errors.saveTheme',
  'save-preferences': 'errors.savePreferences',
  'load-preferences': 'errors.loadPreferences',
} as const

export function LocaleNotice() {
  const { t } = useTranslation()
  const error = useLocaleStore((state) => state.error)
  const warning = useLocaleStore((state) => state.warning)
  const hydrate = useLocaleStore((state) => state.hydrate)
  if (!error && !warning) return null
  return (
    <div className="locale-notice" role="alert">
      <span>{t(error ? messages[error.reason] : 'errors.invalidPreferences')}</span>
      {error?.reason === 'load-preferences' && (
        <Button size="sm" variant="ghost" onClick={() => void hydrate()}>
          {t('common.retry')}
        </Button>
      )}
    </div>
  )
}
