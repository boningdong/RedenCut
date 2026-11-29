import {
  DEFAULT_BOOKMARK_COLOR,
  type BookmarkDetails,
  type Clip,
  type ClipBookmark,
  type TimelineBookmark,
  type Track,
  type TrackContent,
} from '@shared/ProjectTypes'
import { getIndependentTracks } from '@shared/SourceRouting'

export type BookmarkKind = 'timeline' | 'clip'
export type PositionedBookmark = BookmarkDetails & { id: string; time: number } & (
    { kind: 'timeline' } | { kind: 'clip'; clipId: string; trackColor: string }
  )

export function bookmarksInSourceRange(
  bookmarks: ClipBookmark[] | undefined,
  start: number,
  end: number,
): ClipBookmark[] | undefined {
  const kept = bookmarks?.filter(({ sourceTime }) => sourceTime >= start && sourceTime < end)
  if (!kept?.length) return undefined
  return kept.length === bookmarks?.length ? bookmarks : kept
}

export function clipsAtBookmarkTime(tracks: Track[], selectedIds: string[], time: number): Clip[] {
  return getIndependentTracks(tracks).flatMap((track) =>
    track.clips.filter(
      (clip) =>
        selectedIds.includes(clip.id) &&
        time >= clip.outputStart &&
        time < clip.outputStart + (clip.sourceEnd - clip.sourceStart),
    ),
  )
}

export function newBookmarkDetails() {
  return { id: crypto.randomUUID(), color: DEFAULT_BOOKMARK_COLOR }
}

export function positionBookmarks(
  fixed: TimelineBookmark[],
  tracks: TrackContent[],
): PositionedBookmark[] {
  return [
    ...fixed.map((bookmark) => ({ ...bookmark, kind: 'timeline' as const })),
    ...tracks.flatMap((track) =>
      track.clips.flatMap((clip) =>
        (clip.bookmarks ?? []).map((bookmark) => ({
          ...bookmark,
          kind: 'clip' as const,
          clipId: clip.id,
          trackColor: track.color,
          time: clip.outputStart + (bookmark.sourceTime - clip.sourceStart),
        })),
      ),
    ),
  ].sort((a, b) => a.time - b.time || a.id.localeCompare(b.id))
}
