import { getAudioPlayerInstance } from '@shared/PlayerTypes'
import type { KeyboardEvent as TranscriptKeyEvent } from 'react'
import type { BookmarkKind, PositionedBookmark } from '../domain/TimelineBookmarks'
import { useEditorStore } from '../stores/editor.store'
import { usePlaybackStore } from '../stores/PlaybackStore'
import { useTimelineStore } from '../stores/TimelineStore'

export function isBookmarkShortcut(event: KeyboardEvent): boolean {
  return (
    event.code === 'KeyB' &&
    !event.defaultPrevented &&
    !event.isComposing &&
    !event.repeat &&
    !event.altKey &&
    !event.shiftKey
  )
}

/** Opt in only from the editor's read-only transcript host. */
export function handleTranscriptBookmarkShortcut(event: TranscriptKeyEvent<HTMLElement>): boolean {
  if (
    event.metaKey ||
    event.ctrlKey ||
    !isBookmarkShortcut(event.nativeEvent) ||
    !(event.target instanceof HTMLElement) ||
    event.target.closest('button, input, select, textarea, [role="menu"], [role="dialog"]') ||
    event.target.closest('[contenteditable]') !== event.currentTarget
  )
    return false
  event.preventDefault()
  event.stopPropagation()
  addBookmarkAtPlayhead('timeline')
  return true
}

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
