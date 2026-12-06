import { useEffect, useRef, useState } from 'react'
import { useTranslation } from '../../i18n/useTranslation'

export function ClipGroupNameDialog({
  name,
  onClose,
  onSave,
}: {
  name?: string
  onClose(): void
  onSave(name: string): void
}) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(name ?? '')
  useEffect(() => {
    const element = dialog.current!
    const opener = document.activeElement
    element.showModal()
    input.current?.select()
    return () => {
      element.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      className="clip-group-name-dialog"
      aria-label={t('clipProtection.renameGroup')}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          onSave(draft)
        }}
      >
        <label>
          {t('clipProtection.groupName')}
          <input
            ref={input}
            value={draft}
            onChange={(event) => setDraft(event.currentTarget.value)}
          />
        </label>
        <div className="mix-dialog-actions">
          <button type="button" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="mix-primary">
            {t('common.save')}
          </button>
        </div>
      </form>
    </dialog>
  )
}
