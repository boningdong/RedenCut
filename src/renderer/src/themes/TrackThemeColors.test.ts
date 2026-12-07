import { expect, test } from 'vitest'
import type { Track } from '@shared/ProjectTypes'
import { TRACK_COLORS } from '@shared/trackColors'
import { resolveTrackThemeColors } from './TrackThemeColors'

test('themes positions modulo eight while preserving non-default and legacy project colors', () => {
  const saved = ['#6366f1', ...TRACK_COLORS.slice(1), TRACK_COLORS[0], '#123456']
  const tracks = saved.map((color, index) => ({ id: `track-${index}`, color }) as Track)
  const palette = [
    '#AABBCC',
    '#ABCABC',
    '#BBCCDD',
    '#CCAADD',
    '#CCDD00',
    '#AA6699',
    '#883322',
    '#123444',
  ]
  expect([...resolveTrackThemeColors(tracks).values()]).toEqual([
    ...TRACK_COLORS,
    TRACK_COLORS[0],
    '#123456',
  ])
  expect([...resolveTrackThemeColors(tracks, palette).values()]).toEqual([
    ...palette,
    palette[0],
    '#123456',
  ])
  expect(tracks.map(({ color }) => color)).toEqual(saved)
})
