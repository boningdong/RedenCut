import { useMemo } from 'react'
import { shallow } from 'zustand/shallow'
import type { Clip, Track, TrackContent } from '@shared/ProjectTypes'
import { withoutClipProtection } from '../domain/ClipProtection'
import { useTimelineStore } from '../stores/TimelineStore'

/** Volume stays in the source store for playback and saving, outside content subscriptions. */
export function useTrackContent(): TrackContent[] {
  return useSelectedTrackContent(false)
}

export function useTranscriptTrackContent(): TrackContent[] {
  return useSelectedTrackContent(true)
}

function useSelectedTrackContent(forTranscript: boolean): TrackContent[] {
  const select = useMemo(() => {
    let previous: TrackContent[] = []
    let input: Track[] | undefined
    return (state: { tracks: Track[] }) => {
      if (input === state.tracks) return previous
      const previousInput = input
      input = state.tracks
      const next = state.tracks.map(
        ({ id, name, clips, muted, solo, color, effects, mixLink, gainDb }, index) => ({
          id,
          name,
          clips: forTranscript
            ? transcriptClips(clips, previousInput?.[index]?.clips, previous[index]?.clips)
            : clips,
          muted,
          solo,
          color,
          effects,
          mixLink,
          gainDb,
        }),
      )
      if (
        previous.length !== next.length ||
        next.some((track, index) => !shallow(track, previous[index]))
      )
        previous = next
      return previous
    }
  }, [forTranscript])
  return useTimelineStore(select)
}

function transcriptClips(
  clips: Clip[],
  previousInput: Clip[] | undefined,
  previous: Clip[] | undefined,
): Clip[] {
  if (clips === previousInput && previous) return previous
  const next = clips.map((clip, index) => {
    const current = previous?.[index]
    if (current && clip === previousInput?.[index]) return current
    const content = withoutClipProtection(clip)
    return current && shallow(content, current) ? current : content
  })
  return previous?.length === next.length && next.every((clip, index) => clip === previous[index])
    ? previous
    : next
}
