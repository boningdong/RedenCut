import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { seekFromTransport } from '../../actions/PlaybackActions'
import { parsePlaybackTimeInput } from '../../domain/PlaybackTimeInput'
import { useTranslation } from '../../i18n/useTranslation'
import type { TimeBasis } from '../../stores/editor.store'

type EntryError = 'invalid' | 'out-of-range'
type Clock = { position: string; duration: string }

export function PlaybackCounter({
  editClock,
  playbackClock,
  timeBasis,
  onToggleBasis,
  canSeek,
}: {
  editClock: Clock
  playbackClock: Clock
  timeBasis: TimeBasis
  onToggleBasis: () => void
  canSeek: boolean
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<EntryError | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const messageId = useId()
  const editing = draft !== null
  const showingEditTime = timeBasis === 'edit'
  const { position, duration } = showingEditTime ? editClock : playbackClock
  const editTimeLabel = t('transport.editTime')
  const playbackTimeLabel = t('transport.playbackTime')
  const basisLabel = showingEditTime ? editTimeLabel : playbackTimeLabel
  const nextBasisLabel = showingEditTime ? playbackTimeLabel : editTimeLabel
  const jumpLabel = t(showingEditTime ? 'transport.jumpToPlaybackTime' : 'transport.jumpToTime')
  const durationLength = Math.max(editClock.duration.length, playbackClock.duration.length)
  const counterLength = Math.max(
    durationLength,
    editClock.position.length,
    playbackClock.position.length,
  )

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
      <div className="transport-time-readout">
        <div
          className="transport-counter"
          style={{ width: `calc(${counterLength} * (1ch + 0.5px) + 12px)` }}
        >
          {editing ? (
            <input
              ref={input}
              className="transport-counter-control"
              type="text"
              aria-label={jumpLabel}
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
              aria-label={t(
                showingEditTime ? 'transport.jumpEditCounter' : 'transport.jumpCounter',
                {
                  time: position,
                  basis: basisLabel,
                },
              )}
              title={canSeek ? jumpLabel : undefined}
              disabled={!canSeek}
              onClick={() => setDraft(playbackClock.position)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && event.repeat) event.preventDefault()
              }}
            >
              {position}
            </button>
          )}
        </div>
        <small style={{ minWidth: `calc(${durationLength + 2} * (1ch + 0.5px))` }}>
          / {duration}
        </small>
      </div>
      <button
        type="button"
        className="transport-time-basis"
        aria-label={t('transport.timeBasisAction', { active: basisLabel, next: nextBasisLabel })}
        onClick={onToggleBasis}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.repeat) event.preventDefault()
        }}
      >
        <span className="transport-time-light" aria-hidden="true" data-active={showingEditTime}>
          E
        </span>
        <span className="transport-time-light" aria-hidden="true" data-active={!showingEditTime}>
          P
        </span>
        <span className="transport-time-basis-tooltip" aria-hidden="true">
          {t('transport.timeBasisTooltip')}
        </span>
      </button>
      {editing && (
        <div
          id={messageId}
          className="transport-counter-message"
          role="status"
          data-invalid={error !== null}
        >
          {showingEditTime ? t('transport.jumpPlaybackHint', { message }) : message}
        </div>
      )}
    </div>
  )
}
