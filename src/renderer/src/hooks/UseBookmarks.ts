import { useMemo } from 'react'
import { positionBookmarks } from '../domain/TimelineBookmarks'
import { useTimelineStore } from '../stores/TimelineStore'
import { useTrackContent } from './UseTrackContent'

export function useBookmarks() {
  const fixed = useTimelineStore((state) => state.timelineBookmarks)
  const tracks = useTrackContent()
  return useMemo(() => positionBookmarks(fixed, tracks), [fixed, tracks])
}
