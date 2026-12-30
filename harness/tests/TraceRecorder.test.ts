import { join } from 'node:path'
import type { BrowserContext } from 'playwright'
import { afterEach, expect, test, vi } from 'vitest'
import type { RunArtifacts } from '../artifacts/RunArtifacts'
import { TraceRecorder, traceFlushTimeout } from '../artifacts/TraceRecorder'

afterEach(() => {
  vi.useRealTimers()
})

test('trace opt-in is bounded and respects explicit shutdown limits', () => {
  expect(traceFlushTimeout(undefined, undefined)).toBeUndefined()
  expect(traceFlushTimeout(200, undefined)).toBe(200)
  expect(traceFlushTimeout(undefined, 60_000)).toBe(60_000)
  expect(traceFlushTimeout(200, 60_000)).toBe(200)
  expect(traceFlushTimeout(5000, 100)).toBe(100)
  for (const value of [0, -1, 0.5, 60_001, Infinity, NaN])
    expect(() => traceFlushTimeout(undefined, value)).toThrow(RangeError)
})

async function recording(generation: number, write: () => Promise<void>) {
  const record = vi.fn()
  const stop = vi.fn(write)
  const artifacts = { record, generationDirectory: () => `generation-${generation}` }
  const recorder = new TraceRecorder(artifacts as unknown as RunArtifacts, generation)
  await recorder.start({ tracing: { start: vi.fn(), stop } } as unknown as BrowserContext)
  return { recorder, record, stop }
}

test('a delayed trace finishes within the opt-in bound and is stopped only once', async () => {
  vi.useFakeTimers()
  const { recorder, record, stop } = await recording(
    1,
    () => new Promise((resolve) => setTimeout(resolve, 23_000)),
  )
  const closing = recorder.stop(60_000)
  await recorder.stop(60_000)
  await vi.advanceTimersByTimeAsync(23_000)
  await closing
  expect(stop).toHaveBeenCalledTimes(1)
  expect(record).toHaveBeenLastCalledWith(1, 'trace', {
    state: 'complete',
    path: join('generation-1', 'trace.zip'),
  })
})

test('rejected writes record incomplete evidence', async () => {
  const { recorder, record } = await recording(1, async () => {
    throw new Error('write failed')
  })
  await recorder.stop(100)
  expect(record).toHaveBeenLastCalledWith(1, 'trace', {
    state: 'incomplete',
    error: 'Error: write failed',
  })
})

test.each(['stall', 'resolve', 'reject'])(
  'timeout remains final across generations: %s',
  async (outcome) => {
    vi.useFakeTimers()
    let resolveWrite!: () => void
    let rejectWrite!: (reason: Error) => void
    const first = await recording(
      1,
      () =>
        new Promise((resolve, reject) => {
          resolveWrite = resolve
          rejectWrite = reject
        }),
    )
    const closing = first.recorder.stop(100)
    await vi.advanceTimersByTimeAsync(100)
    await closing
    const second = await recording(2, async () => {})
    if (outcome === 'resolve') resolveWrite()
    if (outcome === 'reject') rejectWrite(new Error('late failure'))
    await second.recorder.stop(100)
    await vi.advanceTimersByTimeAsync(1)
    expect(first.record).toHaveBeenCalledTimes(2)
    expect(first.record).toHaveBeenLastCalledWith(1, 'trace', {
      state: 'incomplete',
      error: 'Error: TRACE_FLUSH_TIMEOUT',
    })
    expect(second.record).toHaveBeenLastCalledWith(2, 'trace', {
      state: 'complete',
      path: join('generation-2', 'trace.zip'),
    })
  },
)
