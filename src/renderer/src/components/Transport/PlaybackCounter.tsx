import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { seekFromTransport } from '../../actions/PlaybackActions'
import { parsePlaybackTimeInput } from '../../domain/PlaybackTimeInput'
import { useTranslation } from '../../i18n/useTranslation'

type EntryError = 'invalid' | 'out-of-range'

export function PlaybackCounter({
  position,
  duration,
  canEdit,
}: {
  position: string
  duration: string
  canEdit: boolean
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<EntryError | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const messageId = useId()
  const editing = draft !== null

  useLayoutEffect(() => {
    if (editing) {
      input.current?.focus()
      input.current?.select()
    } else if (restoreFocus.current) {
      restoreFocus.current = false
      button.current?.focus()
    }
  }, [editing])

  function close(focusCounter: boolean) {
    restoreFocus.current = focusCounter
    setDraft(null)
    setError(null)
  }

  function handleInputKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || (event.key !== 'Escape' && event.key !== 'Enter')) return
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat) return
    if (event.key === 'Escape') {
      close(true)
      return
    }

    const time = parsePlaybackTimeInput(event.currentTarget.value)
    if (!time) {
      setError('invalid')
      return
    }

    const result = seekFromTransport(time)
    if (result === 'out-of-range') setError(result)
    else close(true)
  }

  const message =
    error === 'invalid'
      ? t('transport.jumpInvalid')
      : error === 'out-of-range'
        ? t('transport.jumpOutOfRange')
        : t('transport.jumpHint')

  return (
    <div className="transport-time">
      <div
        className="transport-counter"
        style={{
          width: `calc(${Math.max(position.length, duration.length)} * (1ch + 0.5px) + 12px)`,
        }}
      >
        {editing ? (
          <input
            ref={input}
            className="transport-counter-control"
            type="text"
            aria-label={t('transport.jumpToTime')}
            aria-describedby={messageId}
            aria-invalid={error !== null}
            value={draft}
            onChange={(event) => {
              setDraft(event.currentTarget.value)
              setError(null)
            }}
            onKeyDown={handleInputKey}
            onBlur={() => close(false)}
            spellCheck={false}
          />
        ) : (
          <button
            ref={button}
            className="transport-counter-control"
            type="button"
            aria-label={t('transport.jumpCounter', { time: position })}
            title={canEdit ? t('transport.jumpToTime') : undefined}
            disabled={!canEdit}
            onClick={() => setDraft(position)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && event.repeat) event.preventDefault()
            }}
          >
            {position}
          </button>
        )}
      </div>
      <small>/ {duration}</small>
      {editing && (
        <div
          id={messageId}
          className="transport-counter-message"
          role="status"
          data-invalid={error !== null}
        >
          {message}
        </div>
      )}
    </div>
  )
}
