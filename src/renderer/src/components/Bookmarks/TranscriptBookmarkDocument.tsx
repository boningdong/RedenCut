import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useBookmarks } from '../../hooks/UseBookmarks'
import type { PositionedBookmark } from '../../domain/TimelineBookmarks'
import { timelineValuesEqual } from '../../domain/TimelineSnapshot'
import { useTimelineStore } from '../../stores/TimelineStore'
import { useTranslation } from '../../i18n/useTranslation'
import { BookmarkButton } from './BookmarkButton'

export interface BookmarkSpeechPosition {
  id: string
  start: number
  end: number
  clipIds: string[]
}

interface BookmarkLayout {
  id: string
  top: number
  inline?: { left: number; top: number }
}

function revealBookmarkSelection(
  scroll: HTMLDivElement,
  note: HTMLButtonElement,
  marker: HTMLButtonElement | null,
) {
  const viewportTop = scroll.getBoundingClientRect().top + scroll.clientTop
  const viewportHeight = scroll.clientHeight
  if (!viewportHeight) return

  const card = note.getBoundingClientRect()
  const inline = marker?.getBoundingClientRect()
  const top = Math.min(card.top, inline?.top ?? card.top)
  const bottom = Math.max(card.bottom, inline?.bottom ?? card.bottom)
  let target = { top, bottom }
  if (bottom - top > viewportHeight) {
    // A long description can extend below the viewport. Keep its title and inline marker
    // together when possible, otherwise prioritize the card's title.
    const titleBottom = note.querySelector('strong')?.getBoundingClientRect().bottom ?? card.top
    const headingBottom = Math.max(titleBottom, inline?.bottom ?? card.top)
    target =
      headingBottom - top <= viewportHeight
        ? { top, bottom: headingBottom }
        : { top: card.top, bottom: titleBottom }
  }

  if (target.top < viewportTop) scroll.scrollTop += target.top - viewportTop
  else if (target.bottom > viewportTop + viewportHeight)
    scroll.scrollTop += target.bottom - viewportTop - viewportHeight
}

function TranscriptBookmarkLayer({
  bookmarks,
  speech,
  elements,
  documentRef,
}: {
  bookmarks: PositionedBookmark[]
  speech: BookmarkSpeechPosition[]
  elements: RefObject<Map<string, HTMLSpanElement>>
  documentRef: RefObject<HTMLDivElement | null>
}) {
  const { t } = useTranslation()
  const selected = useTimelineStore((state) => state.selectedBookmarkId)
  const gutter = useRef<HTMLElement>(null)
  const inlineLayer = useRef<HTMLDivElement>(null)
  const revealed = useRef<string | null>(null)
  const [layout, setLayout] = useState<{
    notes: BookmarkLayout[]
    bottom: number
    selectedId: string | null
  }>({
    notes: [],
    bottom: 0,
    selectedId: null,
  })
  useLayoutEffect(() => {
    const content = documentRef.current
    const rail = gutter.current
    if (!content || !rail) return
    const measure = () => {
      const bounds = content.getBoundingClientRect()
      const visible = speech
        .flatMap((unit) => {
          const first = elements.current.get(unit.id)?.getClientRects()[0]
          return first?.height
            ? [
                {
                  ...unit,
                  x: first.left - bounds.left,
                  top: first.top - bounds.top,
                  bottom: first.bottom - bounds.top,
                },
              ]
            : []
        })
        .sort((a, b) => a.start - b.start)
      const byId = new Map(
        [...rail.querySelectorAll<HTMLButtonElement>('[data-bookmark-id]')].map((button) => [
          button.dataset.bookmarkId,
          button.offsetHeight,
        ]),
      )
      let cursor = 8
      const linePositions = new Map<number, number[]>()
      const notes = bookmarks.map((bookmark) => {
        const anchor = visible
          .filter(
            (position) =>
              position.start <= bookmark.time &&
              bookmark.time < position.end &&
              (bookmark.kind === 'timeline' || position.clipIds.includes(bookmark.clipId)),
          )
          .sort((a, b) => a.top - b.top || a.x - b.x)[0]
        let desiredTop = anchor?.top
        let inline: BookmarkLayout['inline']
        if (anchor) {
          const used = linePositions.get(anchor.top) ?? []
          const maxLeft = Math.max(2, bounds.width - 14)
          const leftEdge = Math.min(maxLeft, Math.max(2, anchor.x - 8))
          let left = leftEdge
          while (left < maxLeft && used.some((x) => Math.abs(x - left) < 14)) left += 14
          if (left > maxLeft || used.some((x) => Math.abs(x - left) < 14)) {
            left = leftEdge
            while (left > 2 && used.some((x) => Math.abs(x - left) < 14)) left -= 14
          }
          left = Math.max(2, left)
          used.push(left)
          linePositions.set(anchor.top, used)
          inline = { left, top: Math.max(0, anchor.top - 5) }
        } else {
          const nextIndex = visible.findIndex((position) => position.start > bookmark.time)
          const next = visible[nextIndex]
          const previous = visible[(next ? nextIndex : visible.length) - 1]
          desiredTop =
            previous && next
              ? previous.bottom + Math.max(0, next.top - previous.bottom) / 2
              : previous
                ? bounds.height
                : 8
        }
        const top = Math.max(cursor, desiredTop ?? 8)
        cursor = top + (byId.get(bookmark.id) ?? 30) + 6
        return { id: bookmark.id, top, inline }
      })
      const next = { notes, bottom: cursor + 6, selectedId: selected }
      setLayout((current) => (timelineValuesEqual(current, next) ? current : next))
    }
    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(content)
    observer?.observe(rail)
    for (const button of rail.querySelectorAll('button')) observer?.observe(button)
    return () => observer?.disconnect()
  }, [bookmarks, speech, selected, elements, documentRef])

  useLayoutEffect(() => {
    if (!selected) {
      revealed.current = null
      return
    }
    // Measure the committed positions, after collapsing the previous note.
    if (layout.selectedId !== selected || revealed.current === selected) return
    const rail = gutter.current
    const scroll = rail?.closest<HTMLDivElement>('.bookmark-transcript-scroll')
    const selectedButton = 'button[aria-pressed="true"]'
    const note = rail?.querySelector<HTMLButtonElement>(selectedButton)
    if (!scroll || !note) return
    const marker = inlineLayer.current?.querySelector<HTMLButtonElement>(selectedButton) ?? null
    revealBookmarkSelection(scroll, note, marker)
    revealed.current = selected
  }, [layout, selected])

  const positions = new Map(layout.notes.map((note) => [note.id, note]))
  return (
    <>
      <div className="bookmark-inline-layer" ref={inlineLayer}>
        {bookmarks.map((bookmark) => {
          const inline = positions.get(bookmark.id)?.inline
          return (
            inline && (
              <BookmarkButton
                key={bookmark.id}
                bookmark={bookmark}
                surface="inline"
                style={inline}
              />
            )
          )
        })}
      </div>
      <aside
        ref={gutter}
        aria-label={t('bookmarks.title')}
        className="bookmark-gutter-rail"
        style={{ minHeight: layout.bottom }}
      >
        {bookmarks.map((bookmark) => (
          <BookmarkButton
            key={bookmark.id}
            bookmark={bookmark}
            surface="gutter"
            style={{ top: positions.get(bookmark.id)?.top ?? 8 }}
          />
        ))}
      </aside>
    </>
  )
}

export function TranscriptBookmarkDocument({
  children,
  speech,
  elements,
  documentRef,
  scrollRef,
}: {
  children: ReactNode
  speech: BookmarkSpeechPosition[]
  elements: RefObject<Map<string, HTMLSpanElement>>
  documentRef: RefObject<HTMLDivElement | null>
  scrollRef?: RefObject<HTMLDivElement | null>
}) {
  const bookmarks = useBookmarks()
  const generation = useTimelineStore((state) => state.projectGeneration)
  return (
    <div className="bookmark-transcript-scroll" ref={scrollRef}>
      <div className="bookmark-transcript-content" data-has-bookmarks={bookmarks.length > 0}>
        {children}
        {bookmarks.length > 0 && (
          <TranscriptBookmarkLayer
            key={generation}
            bookmarks={bookmarks}
            speech={speech}
            elements={elements}
            documentRef={documentRef}
          />
        )}
      </div>
    </div>
  )
}
