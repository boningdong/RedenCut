import { useCallback, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { seekToBookmark } from '../../actions/BookmarkActions'
import type { PositionedBookmark } from '../../domain/TimelineBookmarks'
import { useTranslation } from '../../i18n/useTranslation'
import { useTimelineStore } from '../../stores/TimelineStore'
import { trackPresentationColor } from '../../themes/trackColors'
import { EditorContextMenu } from '../ui/EditorContextMenu'
import { BookmarkPopover } from './BookmarkPopover'

export function BookmarkGlyph({ clip = false }: { clip?: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" data-clip={clip}>
      <path className="bookmark-outer" d="M2.6 1.7h10.8v9.2L8 14.6l-5.4-3.7Z" />
      {clip && <path className="bookmark-core" d="M5.2 4.2h5.6v5.3L8 11.5 5.2 9.5Z" />}
    </svg>
  )
}

export function bookmarkTimeLabel(time: number): string {
  const rounded = Math.round(time * 100) / 100
  const minutes = Math.floor(rounded / 60)
  return `${minutes}:${(rounded % 60).toFixed(2).padStart(5, '0')}`
}

function BookmarkEditor({
  bookmark,
  anchor,
  onClose,
}: {
  bookmark: PositionedBookmark
  anchor: React.RefObject<HTMLButtonElement | null>
  onClose(): void
}) {
  const { t } = useTranslation()
  const [color, setColor] = useState(bookmark.color)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    useTimelineStore.getState().changeBookmark(bookmark.id, {
      color: String(data.get('color')),
      label: String(data.get('label')),
      description: String(data.get('description')),
    })
    onClose()
  }
  return (
    <BookmarkPopover anchor={anchor} label={t('bookmarks.edit')} onClose={onClose}>
      <h2>{t('bookmarks.edit')}</h2>
      <form className="bookmark-form" onSubmit={submit}>
        <label>
          {t('bookmarks.label')}
          <input name="label" defaultValue={bookmark.label ?? ''} />
        </label>
        <label>
          {t('bookmarks.description')}
          <textarea name="description" rows={4} defaultValue={bookmark.description ?? ''} />
        </label>
        <div className="bookmark-color-fields">
          <label>
            {t('bookmarks.color')}
            <input
              name="color"
              value={color}
              pattern="#[0-9a-fA-F]{6}"
              required
              onChange={(event) => setColor(event.target.value)}
            />
          </label>
          <input
            type="color"
            aria-label={t('bookmarks.pickColor')}
            value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : bookmark.color}
            onChange={(event) => setColor(event.target.value)}
          />
        </div>
        <footer>
          <button type="button" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit">{t('common.save')}</button>
        </footer>
      </form>
    </BookmarkPopover>
  )
}

export function BookmarkButton({
  bookmark,
  surface,
  style,
}: {
  bookmark: PositionedBookmark
  surface: 'ruler' | 'inline' | 'gutter' | 'list'
  style?: CSSProperties
}) {
  const { t } = useTranslation()
  const selected = useTimelineStore((state) => state.selectedBookmarkId === bookmark.id)
  const anchor = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [editing, setEditing] = useState(false)
  const closeMenu = useCallback(() => setMenu(null), [])
  const closeEditor = useCallback(() => {
    setEditing(false)
    anchor.current?.focus({ preventScroll: true })
  }, [])
  const revealMenu = (x: number, y: number) => {
    anchor.current?.focus({ preventScroll: true })
    setMenu({ x, y })
  }
  const title = bookmark.label || t('bookmarks.untitled')
  const kind = t(`bookmarks.${bookmark.kind}`)
  const time = bookmarkTimeLabel(bookmark.time)
  const summary = t('bookmarks.summary', { label: title, kind, time })
  return (
    <>
      <button
        type="button"
        ref={anchor}
        className={`bookmark-button bookmark-${surface}`}
        data-bookmark-id={bookmark.id}
        data-bookmark-kind={bookmark.kind}
        aria-label={summary}
        aria-pressed={selected}
        title={summary}
        style={
          {
            ...style,
            '--bookmark-fill': bookmark.color,
            '--bookmark-outline':
              bookmark.kind === 'clip'
                ? trackPresentationColor(bookmark.trackColor)
                : bookmark.color,
          } as CSSProperties
        }
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => {
          if (surface === 'inline') event.preventDefault()
        }}
        onClick={(event) => {
          event.stopPropagation()
          seekToBookmark(bookmark)
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          event.stopPropagation()
          revealMenu(event.clientX, event.clientY)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
          event.preventDefault()
          event.stopPropagation()
          const bounds = event.currentTarget.getBoundingClientRect()
          revealMenu(bounds.left, bounds.bottom)
        }}
      >
        {surface === 'inline' ? (
          <span aria-hidden="true" />
        ) : (
          <BookmarkGlyph clip={bookmark.kind === 'clip'} />
        )}
        {(surface === 'gutter' || surface === 'list') && (
          <span className="bookmark-row-text">
            <strong>{title}</strong>
            {(surface === 'list' || selected) && (
              <small>
                {time} · {kind}
              </small>
            )}
            {surface === 'gutter' && selected && bookmark.description && (
              <span className="bookmark-description">{bookmark.description}</span>
            )}
          </span>
        )}
      </button>
      {menu && (
        <EditorContextMenu
          {...menu}
          onClose={closeMenu}
          items={[
            { id: 'edit-bookmark', label: t('bookmarks.edit'), action: () => setEditing(true) },
            {
              id: 'remove-bookmark',
              label: t('bookmarks.remove'),
              action: () => useTimelineStore.getState().changeBookmark(bookmark.id, null),
            },
          ]}
        />
      )}
      {editing && <BookmarkEditor bookmark={bookmark} anchor={anchor} onClose={closeEditor} />}
    </>
  )
}
