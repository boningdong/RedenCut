// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Track } from '@shared/ProjectTypes'
import type { WaveformDataProvider } from './WaveformDataProvider'
import { MixClipWaveform } from './MixClipWaveform'
vi.mock('./CanvasWaveform', () => ({
  CanvasWaveform: (props: {
    sourceStartSeconds: number
    amplitudeScale?: number
    gain?: number
  }) => (
    <div
      data-canvas-start={props.sourceStartSeconds}
      data-canvas-scale={props.amplitudeScale}
      data-canvas-gain={props.gain}
    />
  ),
}))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
function setup(
  count: number,
  scale = 40,
  fractional = false,
  selectedCount = 2,
  displayProvider?: WaveformDataProvider,
) {
  const clip: Track['clips'][number] = {
    id: 'clip',
    trackId: 'mix',
    audioSourceId: 'audio' as Track['clips'][number]['audioSourceId'],
    sourceStart: 10,
    sourceEnd: 20,
    outputStart: 5,
    gain: 1,
    muted: false,
    effects: [],
    sourceOverrides: [
      {
        id: 'replace',
        sourceStart: fractional ? 11.123459 : 11,
        sourceEnd: fractional ? 13.987651 : 13,
        stemTrackIds: Array.from({ length: selectedCount }, (_, i) => 's' + i),
      },
    ],
  }
  const master: Track = {
    id: 'mix',
    name: 'Mix',
    color: '#aaa',
    clips: [clip],
    muted: false,
    solo: false,
    volume: 1,
    effects: [],
    mixLink: { stemTrackIds: Array.from({ length: count }, (_, i) => 's' + i) },
  }
  const tracks = [
    master,
    ...master.mixLink!.stemTrackIds.map((id) => ({
      ...master,
      id,
      name: id,
      mixLink: undefined,
      clips: [{ ...clip, id: id + '-clip', trackId: id, sourceOverrides: undefined }],
    })),
  ]
  const onEdit = vi.fn()
  const view = render(
    <MixClipWaveform
      clip={clip}
      displayProvider={displayProvider}
      waveformScale={1.7}
      waveformGain={2}
      tracks={tracks}
      providers={new Map([[clip.audioSourceId, {} as WaveformDataProvider]])}
      pxPerSec={scale}
      viewport={{ scrollLeft: 0, width: 1000 }}
      onEdit={onEdit}
    />,
  )
  return { ...view, onEdit }
}
it('opens the exact output bounds without bubbling into clip actions', () => {
  const { onEdit } = setup(3)
  fireEvent.click(screen.getByRole('button', { name: /Sources: s0/ }))
  expect(onEdit).toHaveBeenCalledExactlyOnceWith(6, 8)
})
it('keeps two selected sources layered even with six linked tracks', () => {
  const { container } = setup(6)
  expect(container.querySelector('[data-mix-presentation="layered"]')).not.toBeNull()
  expect(screen.queryByText('2 sources')).toBeNull()
  expect(screen.getByRole('button').title).toBe('Sources: s0 + s1')
})
it('responds to fractional strip and label changes without losing the edit target', () => {
  let resize!: (element: Element, width: number) => void
  const disconnect = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(
        callback: (entries: { target: Element; borderBoxSize: { inlineSize: number }[] }[]) => void,
      ) {
        resize = (target, inlineSize) => callback([{ target, borderBoxSize: [{ inlineSize }] }])
      }
      observe() {}
      disconnect = disconnect
    },
  )
  const { container, onEdit, unmount } = setup(6)
  const strip = container.querySelector<HTMLElement>('.mix-replacement-caption')!
  const full = strip.querySelector('.mix-caption-full')!
  const dots = strip.querySelector('.mix-caption-dots')!
  resize(full, 90.5)
  resize(dots, 11)
  resize(strip, 10.98)
  expect(strip.dataset.caption).toBe('none')
  fireEvent.click(screen.getByRole('button', { name: 'Sources: s0 + s1' }))
  expect(onEdit).toHaveBeenCalledWith(6, 8)
  resize(strip, 11)
  expect(strip.dataset.caption).toBe('dots')
  expect(dots.textContent).toBe('')
  expect(dots.querySelectorAll('i')).toHaveLength(2)
  resize(strip, 90.5)
  expect(strip.dataset.caption).toBe('full')
  expect(full.textContent).toContain('s0s1')
  resize(full, 90.52)
  expect(strip.dataset.caption).toBe('dots')
  unmount()
  expect(disconnect).toHaveBeenCalledOnce()
})

it('keeps fractional replacement boundaries on separate parallel rows', () => {
  const { container } = setup(3, 40, true)
  const rows = container.querySelectorAll('[data-source-override="replace"]')
  expect(rows).toHaveLength(2)
  expect((rows[0] as HTMLElement).style.top).not.toBe((rows[1] as HTMLElement).style.top)
})

it.each([1, 2, 3])('fills available replacement height with %i real source rows', (count) => {
  const { container } = setup(count, 40, false, count)
  const rows = Array.from(
    container.querySelectorAll<HTMLElement>('[data-source-override="replace"]'),
  )
  expect(rows).toHaveLength(count)
  for (const row of rows) {
    expect(parseFloat(row.style.height)).toBeCloseTo(100 / count, 3)
    expect(row.style.height).toMatch(/%$/)
  }
  expect(new Set(rows.map((row) => row.style.top)).size).toBe(count)
  expect(container.querySelector('svg')).toBeNull()
})

it.each([1, 2, 3])('preserves %i colored source waveforms after processing completes', (count) => {
  const provider = {} as WaveformDataProvider
  const { container } = setup(count, 40, false, count, provider)
  const rows = container.querySelectorAll('[data-source-override="replace"]')
  expect(rows).toHaveLength(count)
  for (const row of rows) {
    expect(row.querySelector('[data-canvas-start]')).not.toBeNull()
    expect(row.querySelector('[data-canvas-start]')?.getAttribute('data-canvas-start')).toBe('11')
  }
  expect(container.querySelectorAll('[data-processed-waveform]')).toHaveLength(2)
  expect(container.querySelector('[data-source-override] [data-processed-waveform]')).toBeNull()
  expect(container.querySelectorAll('.mix-caption-full .mix-participant')).toHaveLength(count)
  expect(container.querySelector('[data-mix-presentation="layered"]')).not.toBeNull()
})

it.each([4, 5, 6])('keeps %i selected sources in the original compact presentation', (count) => {
  const { container } = setup(6, 40, false, count, {} as WaveformDataProvider)
  expect(container.querySelector('[data-mix-presentation="combined"]')).not.toBeNull()
  expect(container.querySelectorAll('[data-source-override]')).toHaveLength(0)
  expect(container.querySelectorAll('.mix-combined-wave [data-canvas-start]')).toHaveLength(1)
  expect(container.querySelectorAll('.mix-caption-full .mix-participant')).toHaveLength(count)
  expect(screen.getByText(`${count} sources`)).toBeTruthy()
  expect(
    container
      .querySelector('.mix-combined-wave [data-canvas-start]')
      ?.getAttribute('data-canvas-start'),
  ).toBe('6')
  expect(container.querySelector('svg')).toBeNull()
  expect(container.querySelectorAll('[data-processed-waveform]')).toHaveLength(2)
})

it('does not invent a combined waveform while processed audio is unavailable', () => {
  const { container } = setup(6, 40, false, 4)
  expect(container.querySelector('.mix-combined-wave [data-canvas-start]')).toBeNull()
  expect(
    container.querySelector('.mix-combined-wave')?.getAttribute('data-waveform-updating'),
  ).toBe('true')
  expect(container.querySelector('svg')).toBeNull()
})
