// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WaveformView } from './WaveformView'

function renderZoomedTimeline() {
  const { container } = render(
    <WaveformView duration={10} providersBySource={new Map()} onAddTrack={vi.fn()} />,
  )
  const viewport = container.querySelector<HTMLDivElement>('.audio-timeline-viewport')!
  const content = viewport.firstElementChild as HTMLDivElement
  const contentWidth = () => Number.parseFloat(content.style.width)
  Object.defineProperties(viewport, {
    clientWidth: { value: 800 },
    scrollWidth: { get: contentWidth },
  })
  fireEvent.click(screen.getByTitle('Zoom in'))
  viewport.scrollLeft = 200
  const wheel = (init: WheelEventInit) => {
    const event = new WheelEvent('wheel', { clientX: 300, cancelable: true, ...init })
    viewport.dispatchEvent(event)
    return event
  }
  return { viewport, contentWidth, wheel }
}

describe('WaveformView wheel input', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    )
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('pans with only X when small mixed Y would otherwise cause zoom', () => {
    const { viewport, contentWidth, wheel } = renderZoomedTimeline()
    const before = contentWidth()

    act(() => void wheel({ deltaX: 3, deltaY: 4 }))
    expect(viewport.scrollLeft).toBe(203)
    expect(contentWidth()).toBe(before)

    act(() => {
      expect(wheel({ deltaX: -20, deltaY: 2 }).defaultPrevented).toBe(true)
    })
    expect(viewport.scrollLeft).toBe(183)
    expect(contentWidth()).toBe(before)
  })

  it('zooms at the pointer on the first clear vertical event directly after pan', () => {
    const { viewport, contentWidth, wheel } = renderZoomedTimeline()
    const before = contentWidth()

    act(() => {
      wheel({ deltaX: 3, deltaY: 4 })
      wheel({ deltaX: 2, deltaY: -40 })
    })

    expect(contentWidth()).toBeGreaterThan(before)
    expect(viewport.scrollLeft).toBeCloseTo((203 + 300) * 1.2 - 300)
  })

  it('keeps small pure vertical input as zoom without a modifier', () => {
    const { contentWidth, wheel } = renderZoomedTimeline()
    const before = contentWidth()

    act(() => void wheel({ deltaY: -2 }))
    expect(contentWidth()).toBeGreaterThan(before)

    act(() => void wheel({ deltaY: 2 }))
    expect(contentWidth()).toBeCloseTo(before)
  })

  it('prioritizes the Ctrl-wheel pinch signal over a mixed delta that would pan', () => {
    const { contentWidth, wheel } = renderZoomedTimeline()
    const before = contentWidth()

    act(() => {
      expect(wheel({ ctrlKey: true, deltaX: 8, deltaY: -2 }).defaultPrevented).toBe(true)
    })
    expect(contentWidth()).toBeGreaterThan(before)
  })

  it('leaves native horizontal overflow and non-pixel wheel routing intact', () => {
    const { viewport, contentWidth, wheel } = renderZoomedTimeline()
    const before = contentWidth()

    act(() => {
      expect(wheel({ deltaX: 8 }).defaultPrevented).toBe(false)
      expect(
        wheel({ deltaX: 8, deltaY: 2, deltaMode: WheelEvent.DOM_DELTA_LINE }).defaultPrevented,
      ).toBe(false)
    })
    expect(viewport.scrollLeft).toBe(200)
    expect(contentWidth()).toBe(before)

    act(() => void wheel({ deltaX: 3, deltaY: -4, deltaMode: WheelEvent.DOM_DELTA_LINE }))
    expect(contentWidth()).toBeGreaterThan(before)
  })
})
