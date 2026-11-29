import { getAudioPlayerInstance } from '@shared/PlayerTypes'
import type { BookmarkKind, PositionedBookmark } from '../domain/TimelineBookmarks'
import { useEditorStore } from '../stores/editor.store'
import { usePlaybackStore } from '../stores/PlaybackStore'
import { useTimelineStore } from '../stores/TimelineStore'

export function bookmarkPlayhead(): number {
  return getAudioPlayerInstance()?.getCurrentTime() ?? usePlaybackStore.getState().currentTime
}

export function addBookmarkAtPlayhead(kind: BookmarkKind): boolean {
  return (
    !!useEditorStore.getState().session &&
    useTimelineStore.getState().addBookmarks(kind, bookmarkPlayhead())
  )
}

export function seekToBookmark(bookmark: PositionedBookmark): void {
  useTimelineStore.getState().setSelectedBookmarkId(bookmark.id)
  getAudioPlayerInstance()?.seekTo(bookmark.time, { preserveTimelinePosition: true })
  usePlaybackStore.getState().revealTimelineTime(bookmark.time)
}
