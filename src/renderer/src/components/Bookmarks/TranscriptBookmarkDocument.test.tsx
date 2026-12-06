// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Fragment } from 'react'
import { useTimelineStore } from '../../stores/TimelineStore'
import { TranscriptBookmarkDocument } from './TranscriptBookmarkDocument'
import { BookmarkButton } from './BookmarkButton'

const bookmarks = [
  { id: 'long', time: 1, label: 'Long note', description: 'Long description', color: '#a88bd8' },
  { id: 'short', time: 2, label: 'Short note', color: '#a88bd8' },
]
const speech = [
  { id: 'first', start: 1, end: 1.5, clipIds: [] },
  { id: 'second', start: 2, end: 2.5, clipIds: [] },
]

afterEach(() => {
  cleanup()
  useTimelineStore.getState().reset()
  vi.restoreAllMocks()
})

it.each([180, 300])(
  'keeps both selected representations visible after gutter reflow (%ipx)',
  (height) => {
    useTimelineStore.getState().loadFromProject([], [], bookmarks)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains('bookmark-gutter') &&
        this.dataset.bookmarkId === 'long' &&
        this.getAttribute('aria-pressed') === 'true'
        ? 600
        : 30
    })
    const scrollClass = 'bookmark-transcript-scroll'
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const scrollTop = this.closest(`.${scrollClass}`)?.scrollTop ?? 0
      if (this.classList.contains(scrollClass)) return new DOMRect(0, 0, 600, height)
      const owner = this.closest<HTMLButtonElement>('button')
      if (!owner) return new DOMRect(0, -scrollTop, 440, 180)
      const top =
        (owner.classList.contains('bookmark-inline')
          ? owner.dataset.bookmarkId === 'long'
            ? 15
            : 95
          : Number.parseFloat(owner.style.top)) - scrollTop
      return new DOMRect(0, top, 14, this === owner ? owner.offsetHeight : 18)
    })

    const text = { current: null }
    const elements = { current: new Map<string, HTMLSpanElement>() }
    const { container } = render(
      <TranscriptBookmarkDocument
        tracks={[]}
        speech={speech}
        elements={elements}
        documentRef={text}
      >
        {(inlineBookmarks) => (
          <div ref={text}>
            {speech.map(({ id }, index) => (
              <Fragment key={id}>
                {inlineBookmarks.get(id)?.map((bookmark) => (
                  <BookmarkButton key={bookmark.id} bookmark={bookmark} surface="inline" />
                ))}
                <span
                  ref={(element) => {
                    if (!element) return
                    elements.current.set(id, element)
                    element.getClientRects = () =>
                      [
                        new DOMRect(
                          20,
                          20 + index * 80 - (element.closest(`.${scrollClass}`)?.scrollTop ?? 0),
                          40,
                          18,
                        ),
                      ] as unknown as DOMRectList
                  }}
                >
                  {id}
                </span>
              </Fragment>
            ))}
          </div>
        )}
      </TranscriptBookmarkDocument>,
    )
    const scroll = container.querySelector<HTMLDivElement>(`.${scrollClass}`)!
    const note = (id: string) =>
      container.querySelector<HTMLButtonElement>(`.bookmark-gutter[data-bookmark-id="${id}"]`)!
    const marker = (id: string) =>
      container.querySelector<HTMLButtonElement>(`.bookmark-inline[data-bookmark-id="${id}"]`)!

    fireEvent.click(note('long'))
    scroll.scrollTop = 530
    expect(note('short').getBoundingClientRect().top).toBeGreaterThan(0)
    expect(note('short').getBoundingClientRect().bottom).toBeLessThan(height)
    fireEvent.click(note('short'))
    expect(note('short').getAttribute('aria-pressed')).toBe('true')
    expect(marker('short').getAttribute('aria-pressed')).toBe('true')
    for (const representation of [note('short'), marker('short')]) {
      expect(representation.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
      expect(representation.getBoundingClientRect().bottom).toBeLessThanOrEqual(height)
    }
    expect(scroll.scrollTop).toBeLessThan(530)

    fireEvent.click(note('long'))
    expect(note('long').getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    expect(marker('long').getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    expect(note('long').getBoundingClientRect().bottom).toBeGreaterThan(height)
  },
)
