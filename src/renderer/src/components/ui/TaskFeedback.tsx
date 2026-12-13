import type { ReactNode } from 'react'
import type { PublicMessage } from '@shared/publicMessages'
import { publicMessage } from '../../i18n/messages'
import { useTranslation } from '../../i18n/useTranslation'
import { Button } from './Button'

export function TaskFailure({
  message,
  onDismiss,
  onDiagnostics,
  children,
}: {
  message: PublicMessage
  onDismiss?: () => void
  onDiagnostics?: (ids: string[]) => void
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const id = message.diagnosticId
  return (
    <div className="task-feedback">
      <span role="alert">{publicMessage(t, message)}</span>
      {id && (
        <details>
          <summary>{t('common.details')}</summary>
          <small>
            {t('diagnostics.ids')}: {id}
          </small>
        </details>
      )}
      {id && onDiagnostics && (
        <Button size="sm" onClick={() => onDiagnostics([id])}>
          {t('diagnostics.export')}
        </Button>
      )}
      {children}
      {onDismiss && (
        <Button size="sm" aria-label={t('common.dismiss')} onClick={onDismiss}>
          ×
        </Button>
      )}
    </div>
  )
}
export function meterAttributes(label: string, percent?: number) {
  return {
    role: 'progressbar',
    'aria-label': label,
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-valuenow': percent,
  }
}
