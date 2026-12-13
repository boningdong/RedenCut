import { useCallback, useState } from 'react'
import { useTranslation } from '../../i18n/useTranslation'
import { PreferencesDialog } from '../settings/PreferencesDialog'

type Action = 'remove' | 'text' | 'speakers' | 'both'
export function useConfirmation() {
  const { t } = useTranslation()
  const [request, setRequest] = useState<{
    action: Action
    resolve: (result: boolean) => void
  } | null>(null)
  const confirmAction = useCallback(
    (action: Action) => new Promise<boolean>((resolve) => setRequest({ action, resolve })),
    [],
  )
  const finish = (result: boolean) => {
    setRequest(null)
    request?.resolve(result)
  }
  const remove = request?.action === 'remove'
  const title = t(remove ? 'dialogs.removeTitle' : 'dialogs.resetTitle')
  const confirmation = request && (
    <PreferencesDialog className="confirmation" label={title} onClose={() => finish(false)}>
      <h2>{title}</h2>
      <p>{t(remove ? 'dialogs.removeText' : 'dialogs.resetText')}</p>
      <footer className="dialog-actions">
        <button className="outline" autoFocus onClick={() => finish(false)}>
          {t('common.cancel')}
        </button>
        <button className={remove ? 'button-danger' : 'primary'} onClick={() => finish(true)}>
          {t(`dialogs.${request.action}`)}
        </button>
      </footer>
    </PreferencesDialog>
  )
  return { confirmAction, confirmation }
}
