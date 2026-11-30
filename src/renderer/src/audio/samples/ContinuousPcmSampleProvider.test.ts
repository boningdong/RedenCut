import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AudioSourceId } from '@shared/ProjectTypes'
import { ContinuousPcmSampleProvider } from './ContinuousPcmSampleProvider'

const SOURCE_ID = '550e8400-e29b-41d4-a716-446655440000' as AudioSourceId

afterEach(() => vi.unstubAllGlobals())

describe('ContinuousPcmSampleProvider', () => {
  it('shares a frame-aligned page between reads and returns independently owned samples', async () => {
    const bytes = new Uint8Array(800)
    const view = new DataView(bytes.buffer)
    ;[0.25, -0.5, 0.75, -1].forEach((value, index) => view.setFloat32(80 + index * 4, value, true))
    const fetch = vi.fn().mockResolvedValue(new Response(bytes, { status: 206 }))
    vi.stubGlobal('fetch', fetch)
    const provider = new ContinuousPcmSampleProvider({
      audioSourceId: SOURCE_ID,
      sampleRate: 48_000,
      channels: 2,
      frameCount: 100,
    })

    const chunk = await provider.readFrames(10, 2, new AbortController().signal)

    expect(fetch).toHaveBeenCalledWith(`redencut://cache/${SOURCE_ID}/pcm`, {
      headers: { Range: 'bytes=0-799' },
      signal: expect.any(AbortSignal),
    })
    expect([...chunk.channels[0]]).toEqual([0.25, 0.75])
    expect([...chunk.channels[1]]).toEqual([-0.5, -1])
    chunk.channels[0][1] = 0
    const second = await provider.readFrames(11, 1, new AbortController().signal)
    expect(second.channels[0][0]).toBe(0.75)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('clamps at EOF and rejects a server that ignores the range', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(new Uint8Array(8), { status: 200 })),
    )
    const provider = new ContinuousPcmSampleProvider({
      audioSourceId: SOURCE_ID,
      sampleRate: 48_000,
      channels: 1,
      frameCount: 12,
    })

    await expect(provider.readFrames(10, 20, new AbortController().signal)).rejects.toThrow(
      'bounded byte range',
    )
  })

  it('reads across aligned pages for a channel layout that does not divide the page size', async () => {
    const firstPageBytes = Math.floor((256 * 1024) / 12) * 12
    const first = new Uint8Array(firstPageBytes)
    new DataView(first.buffer).setFloat32(firstPageBytes - 12, 0.25, true)
    const last = new Uint8Array(24)
    new DataView(last.buffer).setFloat32(0, 0.5, true)
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(first, { status: 206 }))
      .mockResolvedValueOnce(new Response(last, { status: 206 }))
    vi.stubGlobal('fetch', fetch)
    const provider = new ContinuousPcmSampleProvider({
      audioSourceId: SOURCE_ID,
      sampleRate: 48_000,
      channels: 3,
      frameCount: firstPageBytes / 12 + 2,
    })
    const result = await provider.readFrames(
      firstPageBytes / 12 - 1,
      2,
      new AbortController().signal,
    )
    expect([...result.channels[0]]).toEqual([0.25, 0.5])
    expect(fetch.mock.calls.map(([, init]) => init.headers.Range)).toEqual([
      `bytes=0-${firstPageBytes - 1}`,
      `bytes=${firstPageBytes}-${firstPageBytes + 23}`,
    ])
  })

  it('keeps a shared page request alive when one reader aborts', async () => {
    let complete!: (response: Response) => void
    const fetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          complete = resolve
        }),
    )
    vi.stubGlobal('fetch', fetch)
    const provider = new ContinuousPcmSampleProvider({
      audioSourceId: SOURCE_ID,
      sampleRate: 48_000,
      channels: 1,
      frameCount: 12,
    })
    const controller = new AbortController()
    const first = provider.readFrames(0, 1, controller.signal)
    const second = provider.readFrames(1, 1, new AbortController().signal)
    controller.abort()
    complete(new Response(new Uint8Array(48), { status: 206 }))
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    await expect(second).resolves.toMatchObject({ frameCount: 1 })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
