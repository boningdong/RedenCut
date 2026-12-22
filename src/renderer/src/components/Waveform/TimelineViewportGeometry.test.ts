import { expect, it } from 'vitest'
import { regionScrollLeft } from './TimelineViewportGeometry'

it.each([400, 658])('keeps the region clear of Edits with %i px exposed', (width) => {
  expect(regionScrollLeft(50, 180, 0, width)).toBe(0)
  for (const [start, end, left] of [
    [width - 20, width + 120, 0],
    [790, 940, 0],
    [20, 170, 800],
  ]) {
    const next = regionScrollLeft(start, end, left, width)
    expect(next).toBeGreaterThanOrEqual(0)
    expect(next).toBeLessThanOrEqual(start)
    expect(next + width).toBeGreaterThanOrEqual(end)
  }
  expect(regionScrollLeft(1000, 2000, 0, width) + width / 2).toBe(1500)
})
