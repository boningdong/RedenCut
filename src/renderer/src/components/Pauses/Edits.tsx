import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getAudioPlayerInstance } from '@shared/PlayerTypes'
import { pendingPauses, type PendingPause } from '../../domain/PauseEdits'
import { usePlaybackStore } from '../../stores/PlaybackStore'
import { useTimelineStore } from '../../stores/TimelineStore'
import { useTranslation } from '../../i18n/useTranslation'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { BookmarkPopover } from '../Bookmarks/BookmarkPopover'
import { bookmarkTimeLabel } from '../Bookmarks/BookmarkButton'
import { ReviewActions } from './ReviewActions'
import './Pauses.css'

export function revealPause(item: PendingPause, panelLeft?: number) {
  getAudioPlayerInstance()?.seekTo(item.start, { preserveTimelinePosition: true })
  usePlaybackStore.getState().revealTimelineTime(item.start, {
    trackId: item.trackId,
    end: item.end,
    panelLeft,
  })
  useTimelineStore.getState().selectRedaction(item.clipId, item.redactionId)
}

const reviewRequest = new EventTarget()
export function openEdits() {
  reviewRequest.dispatchEvent(new Event('open'))
}
function Edits() {
  const { t } = useTranslation()
  const anchor = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const tracks = useTimelineStore((s) => s.tracks)
  const generation = useTimelineStore((s) => s.projectGeneration)
  const review = useTimelineStore((s) => s.reviewPauses)
  const selected = useTimelineStore((s) => s.timelineSelection)
  const items = useMemo(() => pendingPauses(tracks), [tracks])
  const currentEvent = useMemo(() => {
    if (selected?.kind !== 'redaction') return
    for (const track of tracks) {
      const clip = track.clips.find((candidate) => candidate.id === selected.clipId)
      if (clip)
        return clip.redactions?.find((edit) => edit.id === selected.redactionId)?.automatic?.eventId
    }
  }, [selected, tracks])
  const [opened, setOpened] = useState<number | null>(null)
  const open = opened === generation
  useEffect(() => {
    const show = () => setOpened(generation)
    reviewRequest.addEventListener('open', show)
    return () => reviewRequest.removeEventListener('open', show)
  }, [generation])
  const close = useCallback(() => {
    setOpened(null)
    anchor.current?.focus()
  }, [])
  const label = t('pauses.edits')
  const focusClose = useCallback(() => closeButton.current?.focus(), [])
  return (
    <>
      <Button
        ref={anchor}
        size="sm"
        type="button"
        className="transport-bookmarks pause-edits"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpened(open ? null : generation)}
      >
        <Icon name="edits" size={18} />
        {!!items.length && <i />}
      </Button>
      {open && (
        <BookmarkPopover anchor={anchor} label={label} onClose={close}>
          <div className="pause-panel">
            <div className="pause-line">
              <strong>
                {label} <span aria-live="polite">{items.length}</span>
              </strong>
              <div className="pause-bulk">
                <button
                  disabled={!items.length}
                  onClick={() => {
                    if (review('approve')) closeButton.current?.focus()
                  }}
                >
                  {t('pauses.approveAll')}
                </button>
                <button
                  disabled={!items.length}
                  onClick={() => {
                    if (review('remove')) closeButton.current?.focus()
                  }}
                >
                  {t('pauses.removeAll')}
                </button>
              </div>
              <button ref={closeButton} aria-label={t('pauses.close')} onClick={close}>
                <Icon name="close" size={15} />
              </button>
            </div>
            <div className="pause-list">
              {items.map((item) => (
                <PauseRow
                  key={item.eventId}
                  {...item}
                  currentEvent={currentEvent === item.eventId ? currentEvent : undefined}
                  onFinish={focusClose}
                />
              ))}
              {!items.length && <p>{t('pauses.empty')}</p>}
            </div>
          </div>
        </BookmarkPopover>
      )}
    </>
  )
}

// The transport updates on every playback tick. Only store and locale changes affect Edits.
export const EditsButton = memo(Edits)

const PauseRow = memo(function PauseRow({
  currentEvent,
  onFinish,
  ...item
}: PendingPause & { currentEvent?: string; onFinish(): void }) {
  const { t } = useTranslation()
  return (
    <div className="pause-line" data-current={currentEvent === item.eventId}>
      <button
        className="pause-jump"
        aria-current={currentEvent === item.eventId || undefined}
        onClick={(event) =>
          revealPause(
            item,
            event.currentTarget.closest('[role="dialog"]')?.getBoundingClientRect().left,
          )
        }
      >
        <time>{bookmarkTimeLabel(item.start)}</time>{' '}
        {t(item.active ? 'pauses.pause' : 'pauses.off')} · {(item.end - item.start).toFixed(2)}{' '}
        {t('pauses.unit')}
      </button>
      <ReviewActions {...item} onFinish={onFinish} />
    </div>
  )
})
