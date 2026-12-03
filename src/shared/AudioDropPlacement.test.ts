import { expect, test } from 'vitest'
import { TrackSchema } from './ProjectTypes'
import { audioDropStartRanges, canPlaceAudioDrop } from './AudioDropPlacement'

test('uses the full duration and allows exactly adjacent clips without moving them', () => {
  const track = TrackSchema.parse({
    id: 'track',
    name: 'Track',
    clips: [
      {
        id: 'right',
        trackId: 'track',
        audioSourceId: '00000000-0000-4000-8000-000000000001',
        outputStart: 6,
        sourceStart: 0,
        sourceEnd: 2,
      },
      {
        id: 'left',
        trackId: 'track',
        audioSourceId: '00000000-0000-4000-8000-000000000001',
        outputStart: 0,
        sourceStart: 1,
        sourceEnd: 5,
      },
    ],
  })
  expect(audioDropStartRanges(track, 2)).toEqual([
    { start: 4, end: 4 },
    { start: 8, end: Infinity },
  ])
  const place = (outputStart: number, duration: number) =>
    canPlaceAudioDrop([track], { kind: 'existing-track', trackId: track.id, outputStart }, duration)
  expect(place(4, 2)).toBe(true)
  expect(place(4.0001, 2)).toBe(false)
  expect(place(4, 2.01)).toBe(false)
  expect(place(8, 30)).toBe(true)
})
