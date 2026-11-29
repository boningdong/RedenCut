import { useCallback, useRef, useState } from 'react'
import type { PositionedBookmark } from '../../domain/TimelineBookmarks'
import { useBookmarks } from '../../hooks/UseBookmarks'
import { useTranslation } from '../../i18n/useTranslation'
import { useTimelineStore } from '../../stores/TimelineStore'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { BookmarkButton, BookmarkGlyph, bookmarkTimeLabel } from './BookmarkButton'
import { BookmarkPopover } from './BookmarkPopover'
import './Bookmarks.css'

function BookmarkList({
  items,
  label,
  anchor,
  onClose,
  canRemove = false,
}: {
  items: PositionedBookmark[]
  label: string
  anchor: React.RefObject<HTMLButtonElement | null>
  onClose(): void
  canRemove?: boolean
}) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLDivElement>(null)
  return (
    <BookmarkPopover anchor={anchor} label={label} onClose={onClose} keepOpenForBookmarkMenus>
      <h2 ref={heading} tabIndex={-1}>
        {label}
      </h2>
      <div className="bookmark-list" ref={list}>
        {items.map((bookmark, index) => {
          const entry = <BookmarkButton key={bookmark.id} bookmark={bookmark} surface="list" />
          if (!canRemove) return entry
          const remove = t('bookmarks.removeNamed', {
            label: bookmark.label || t('bookmarks.untitled'),
          })
          return (
            <div key={bookmark.id} className="bookmark-manager-row">
              {entry}
              <button
                className="bookmark-remove"
                type="button"
                aria-label={remove}
                title={remove}
                onClick={() => {
                  const buttons =
                    list.current?.querySelectorAll<HTMLButtonElement>('.bookmark-remove')
                  if (useTimelineStore.getState().changeBookmark(bookmark.id, null))
                    (buttons?.[index + 1] ?? buttons?.[index - 1] ?? heading.current)?.focus()
                }}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          )
        })}
        {!items.length && <p>{t('bookmarks.empty')}</p>}
      </div>
    </BookmarkPopover>
  )
}

export function BookmarkManager() {
  const generation = useTimelineStore((state) => state.projectGeneration)
  return <BookmarkManagerTrigger key={generation} />
}

function BookmarkManagerTrigger() {
  const { t } = useTranslation()
  const items = useBookmarks()
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => {
    setOpen(false)
    anchor.current?.focus({ preventScroll: true })
  }, [])
  return (
    <>
      <Button
        ref={anchor}
        size="sm"
        className="transport-bookmarks"
        type="button"
        aria-label={t('bookmarks.title')}
        title={t('bookmarks.title')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name="bookmark" size={18} />
      </Button>
      {open && (
        <BookmarkList
          items={items}
          label={t('bookmarks.title')}
          anchor={anchor}
          onClose={close}
          canRemove
        />
      )}
    </>
  )
}

function BookmarkCluster({ items, left }: { items: PositionedBookmark[]; left: number }) {
  const { t } = useTranslation()
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => {
    setOpen(false)
    anchor.current?.focus({ preventScroll: true })
  }, [])
  const label = t('bookmarks.stacked', { time: bookmarkTimeLabel(items[0].time) })
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="bookmark-button bookmark-ruler"
        style={{ left }}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          setOpen(!open)
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          event.stopPropagation()
          setOpen(true)
        }}
      >
        <BookmarkGlyph />
        <small className="bookmark-cluster-count">{items.length}</small>
      </button>
      {open && <BookmarkList items={items} label={label} anchor={anchor} onClose={close} />}
    </>
  )
}

export function RulerBookmarks({
  items,
  pixelsPerSecond,
  contentWidth,
}: {
  items: PositionedBookmark[]
  pixelsPerSecond: number
  contentWidth: number
}) {
  const groups: { left: number; items: PositionedBookmark[] }[] = []
  for (const bookmark of items) {
    const left = Math.min(
      Math.max(11, bookmark.time * pixelsPerSecond),
      Math.max(11, contentWidth - 11),
    )
    const previous = groups[groups.length - 1]
    if (previous && left - previous.left < 22) previous.items.push(bookmark)
    else groups.push({ left, items: [bookmark] })
  }
  return groups.map(({ left, items: group }) =>
    group.length === 1 ? (
      <BookmarkButton key={group[0].id} bookmark={group[0]} surface="ruler" style={{ left }} />
    ) : (
      <BookmarkCluster key={group[0].id} items={group} left={left} />
    ),
  )
}
