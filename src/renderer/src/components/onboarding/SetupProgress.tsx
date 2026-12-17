import { useTranslation } from '../../i18n/useTranslation'

export function SetupProgress({ step }: { step: 'prepare' | 'finish' }) {
  const { t } = useTranslation()
  return (
    <div className="steps">
      <span>✓ {t('settings.welcomeStep')}</span>
      <span className="line" />
      <span aria-current={step === 'prepare' ? 'step' : undefined}>
        <span className="tick" aria-hidden="true">
          {step === 'finish' && '✓'}
        </span>
        {t('settings.prepareStep')}
      </span>
      <span className="line" />
      <span aria-current={step === 'finish' ? 'step' : undefined}>{t('settings.finishStep')}</span>
    </div>
  )
}
