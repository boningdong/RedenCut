import type { Track } from '@shared/ProjectTypes'
import { TRACK_COLORS, trackPresentationColor } from '@shared/trackColors'

const defaultColors = new Set<string>(TRACK_COLORS)

export function resolveTrackThemeColors(tracks: readonly Track[], palette?: readonly string[]) {
  return new Map(
    tracks.map((track, index) => {
      const color = trackPresentationColor(track.color)
      const themed = palette?.[index % TRACK_COLORS.length]
      return [track.id, themed && defaultColors.has(color.toLowerCase()) ? themed : color]
    }),
  )
}
