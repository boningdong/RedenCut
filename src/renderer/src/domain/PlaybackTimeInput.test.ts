import { expect, it } from 'vitest'
import { parsePlaybackTimeInput, resolvePlaybackTimeInput } from './PlaybackTimeInput'

it.each([
  ['490', false, 490000],
  ['490s', false, 490000],
  [' \t8:10\n', false, 490000],
  ['62:30', false, 3750000],
  ['1:02:30', false, 3750000],
  ['490.125s', false, 490125],
  ['8:10.125', false, 490125],
  ['1:02:30.125', false, 3750125],
  ['+15s', true, 15000],
  ['-2.5s', true, -2500],
  ['+1:30', true, 90000],
  ['-0:15', true, -15000],
  ['+1:02:30', true, 3750000],
  ['-1:02:30', true, -3750000],
])('parses %s', (text, relative, milliseconds) => {
  expect(parsePlaybackTimeInput(text)).toEqual({ relative, milliseconds })
})

it.each([
  '',
  '+',
  '1:60',
  '1:60:00',
  '1:2:60',
  '1::00',
  '.5',
  '1.',
  '1.1234s',
  '1:23s',
  '2s junk',
  '+ 2s',
  '2 s',
  '8:10:12:20',
  '1e3',
  '12345678901234567890',
])('rejects malformed input %j', (text) => {
  expect(parsePlaybackTimeInput(text)).toBeNull()
})

it('accepts endpoints without clamping genuinely out-of-range input', () => {
  expect(resolvePlaybackTimeInput({ relative: false, milliseconds: 300 }, 0, 0.3)).toBe(0.3)
  expect(resolvePlaybackTimeInput({ relative: false, milliseconds: 301 }, 0, 0.3)).toBeNull()
  expect(resolvePlaybackTimeInput({ relative: true, milliseconds: 200 }, 0.1, 0.3)).toBe(0.3)
  expect(resolvePlaybackTimeInput({ relative: true, milliseconds: -200 }, 0.2, 0.3)).toBe(0)
  expect(
    resolvePlaybackTimeInput({ relative: true, milliseconds: 200 }, 0.10000000000000002, 0.3),
  ).toBeNull()
  expect(
    resolvePlaybackTimeInput({ relative: true, milliseconds: -200 }, 0.19999999999999998, 0.3),
  ).toBeNull()
})

it('keeps fractions from a running clock without rounding to a displayed time or audio frame', () => {
  expect(
    resolvePlaybackTimeInput({ relative: true, milliseconds: -125 }, 12.250123, 15),
  ).toBeCloseTo(12.125123, 12)
})
