import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { usePositionedBookmarks } from '../../hooks/UseBookmarks'
import type { TrackContent } from '@shared/ProjectTypes'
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
}

type InlineBookmarks = ReadonlyMap<string, PositionedBookmark[]>

function useInlineBookmarks(
  bookmarks: PositionedBookmark[],
  speech: BookmarkSpeechPosition[],
  elements: RefObject<Map<string, HTMLSpanElement>>,
  documentRef: RefObject<HTMLDivElement | null>,
): InlineBookmarks {
  const [attachments, setAttachments] = useState<[bookmarkId: string, speechId: string][]>([])
  useLayoutEffect(() => {
    const content = documentRef.current
    if (!content || !bookmarks.length) return
    const attach = () => {
      const visibleSpeech = speech.flatMap((speech) => {
        const node = elements.current.get(speech.id)
        return node && content.contains(node) ? [{ speech, node }] : []
      })
      const next = bookmarks.flatMap((bookmark): [string, string][] => {
        let first: (typeof visibleSpeech)[number] | undefined
        for (const candidate of visibleSpeech) {
          const { start, end, clipIds } = candidate.speech
          if (
            bookmark.time < start ||
            bookmark.time >= end ||
            (bookmark.kind === 'clip' && !clipIds.includes(bookmark.clipId))
          )
            continue
          if (
            !first ||
            first.node.compareDocumentPosition(candidate.node) & Node.DOCUMENT_POSITION_PRECEDING
          )
            first = candidate
        }
        return first ? [[bookmark.id, first.speech.id]] : []
      })
      setAttachments((previous) => (timelineValuesEqual(previous, next) ? previous : next))
    }
    attach()
    const observer = new MutationObserver(attach)
    observer.observe(content, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [bookmarks, speech, elements, documentRef])

  return useMemo(() => {
    const byId = new Map(bookmarks.map((bookmark) => [bookmark.id, bookmark]))
    const bySpeech = new Map<string, PositionedBookmark[]>()
    for (const [bookmarkId, speechId] of attachments) {
      const bookmark = byId.get(bookmarkId)
      if (!bookmark) continue
      const row = bySpeech.get(speechId)
      if (row) row.push(bookmark)
      else bySpeech.set(speechId, [bookmark])
    }
    return bySpeech
  }, [attachments, bookmarks])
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
  inlineBookmarks,
}: {
  bookmarks: PositionedBookmark[]
  speech: BookmarkSpeechPosition[]
  elements: RefObject<Map<string, HTMLSpanElement>>
  documentRef: RefObject<HTMLDivElement | null>
  inlineBookmarks: InlineBookmarks
}) {
  const { t } = useTranslation()
  const selected = useTimelineStore((state) => state.selectedBookmarkId)
  const gutter = useRef<HTMLElement>(null)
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
    if (!content || !rail || !bookmarks.length) return
    const measure = () => {
      const bounds = content.getBoundingClientRect()
      const visible = speech
        .flatMap((unit) => {
          const first = elements.current.get(unit.id)?.getClientRects()[0]
          return first?.height
            ? [
                {
                  ...unit,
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
      const inline = new Map(
        [...content.querySelectorAll<HTMLButtonElement>('button.bookmark-inline')].map((button) => [
          button.dataset.bookmarkId,
          button.getBoundingClientRect().top - bounds.top,
        ]),
      )
      let cursor = 8
      const notes = bookmarks.map((bookmark) => {
        let desiredTop = inline.get(bookmark.id)
        if (desiredTop === undefined) {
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
        return { id: bookmark.id, top }
      })
      const next = { notes, bottom: cursor + 6, selectedId: selected }
      setLayout((current) => (timelineValuesEqual(current, next) ? current : next))
    }
    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(content)
    observer?.observe(rail)
    for (const button of rail.querySelectorAll('button')) observer?.observe(button)
    const mutations = new MutationObserver(measure)
    mutations.observe(content, { childList: true, subtree: true })
    return () => {
      observer?.disconnect()
      mutations.disconnect()
    }
  }, [bookmarks, speech, selected, elements, documentRef, inlineBookmarks])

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
    const marker =
      documentRef.current?.querySelector<HTMLButtonElement>(
        `button.bookmark-inline[aria-pressed="true"]`,
      ) ?? null
    revealBookmarkSelection(scroll, note, marker)
    revealed.current = selected
  }, [layout, selected, documentRef])

  const positions = new Map(layout.notes.map((note) => [note.id, note]))
  return (
    <aside
      ref={gutter}
      aria-label={t('bookmarks.title')}
      className="bookmark-gutter-rail"
      style={bookmarks.length ? { minHeight: layout.bottom } : undefined}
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
  )
}

export function TranscriptBookmarkDocument({
  children,
  tracks,
  speech,
  elements,
  documentRef,
  scrollRef,
  showNotes = true,
}: {
  children: (inlineBookmarks: InlineBookmarks) => ReactNode
  tracks: TrackContent[]
  speech: BookmarkSpeechPosition[] | (() => BookmarkSpeechPosition[])
  elements: RefObject<Map<string, HTMLSpanElement>>
  documentRef: RefObject<HTMLDivElement | null>
  scrollRef?: RefObject<HTMLDivElement | null>
  showNotes?: boolean
}) {
  const positioned = usePositionedBookmarks(tracks)
  const bookmarks = showNotes ? positioned : noBookmarks
  const generation = useTimelineStore((state) => state.projectGeneration)
  const speechPositions = useMemo(
    () => (!bookmarks.length ? noSpeech : typeof speech === 'function' ? speech() : speech),
    [bookmarks.length, speech],
  )
  const inlineBookmarks = useInlineBookmarks(bookmarks, speechPositions, elements, documentRef)
  return (
    <div className="bookmark-transcript-scroll" ref={scrollRef}>
      <div className="bookmark-transcript-content">
        {children(inlineBookmarks)}
        <TranscriptBookmarkLayer
          key={generation}
          bookmarks={bookmarks}
          speech={speechPositions}
          elements={elements}
          documentRef={documentRef}
          inlineBookmarks={inlineBookmarks}
        />
      </div>
    </div>
  )
}

const noBookmarks: PositionedBookmark[] = []
const noSpeech: BookmarkSpeechPosition[] = []
