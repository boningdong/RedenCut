// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AudioSampleChunk, AudioSampleProvider } from '@shared/PlayerTypes'
import type { AudioSourceId, Track } from '@shared/ProjectTypes'
import * as renderPlans from '@shared/audio/AudioRenderPlanBuilder'
import { WorkletAudioPlayer as ProductionWorkletAudioPlayer } from './WorkletAudioPlayer'
import { PreviewQueue } from './PreviewQueue'
import type { PreviewRefill } from './PreviewRefill'
import { renderTrackBlock } from '@shared/audio/TrackBlockRenderer'
import { PlaybackTimelineAdapter } from './PlaybackTimelineAdapter'

const SOURCE_ID = '00000000-0000-4000-8000-000000000001' as AudioSourceId

class FakePort {
  close = vi.fn()
  static autoAcknowledge = true
  onmessage: ((event: MessageEvent) => void) | null = null
  messages: { message: Record<string, unknown>; transfer?: Transferable[] }[] = []
  private acceptedFrames = new Map<number, number>()
  private queuedFrames = new Map<number, number>()
  postMessage(message: Record<string, unknown>, transfer?: Transferable[]) {
    this.messages.push({ message, transfer })
    if (FakePort.autoAcknowledge && message.type === 'pcm') {
      const generation = message.generation as number
      const frames = (message.channels as Float32Array[])[0].length
      const acceptedFrames = (this.acceptedFrames.get(generation) ?? 0) + frames
      const queuedFrames = (this.queuedFrames.get(generation) ?? 0) + frames
      this.acceptedFrames.set(generation, acceptedFrames)
      this.queuedFrames.set(generation, queuedFrames)
      queueMicrotask(() =>
        this.onmessage?.({
          data: { type: 'depth', generation, queuedFrames, acceptedFrames },
        } as MessageEvent),
      )
    }
  }

  setQueuedFrames(generation: number, queuedFrames: number): void {
    this.queuedFrames.set(generation, queuedFrames)
  }
}

class FakeNode {
  static instances: FakeNode[] = []
  port = new FakePort()
  connect = vi.fn()
  disconnect = vi.fn()
  constructor() {
    FakeNode.instances.push(this)
  }
}

class FakeContext {
  static instances: FakeContext[] = []
  currentTime = 0
  sampleRate = 48_000
  state = 'running'
  destination = {}
  audioWorklet = { addModule: vi.fn(async () => undefined) }
  createGain() {
    return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }
  }
  resume = vi.fn(async (): Promise<void> => undefined)
  close = vi.fn(async () => undefined)
  constructor() {
    FakeContext.instances.push(this)
  }
}

class TestRefill implements PreviewRefill {
  private readonly sources = new Map<AudioSourceId, AudioSampleProvider>()
  private readonly queues = new Map<number, PreviewQueue>()

  register(samples: AudioSampleProvider) {
    this.sources.set(samples.audioSourceId, samples)
  }
  remove(sourceId: AudioSourceId) {
    this.sources.delete(sourceId)
  }
  async attach(...[config, port, prepared, _signal, report]: Parameters<PreviewRefill['attach']>) {
    const queue = new PreviewQueue(config, port, this.sources, prepared, report)
    this.queues.set(config.generation, queue)
    const receiveControl = port.onmessage!
    port.onmessage = (event) => {
      receiveControl.call(port, event)
      queue.receive(event.data)
    }
    port.postMessage({ type: 'flush', generation: config.generation })
    queue.start()
  }
  prefill(generation: number, requestId: number) {
    this.queues.get(generation)?.requestPrefill(requestId)
  }
  retire(generation: number) {
    this.queues.get(generation)?.close()
    this.queues.delete(generation)
  }
  dispose() {
    for (const generation of this.queues.keys()) this.retire(generation)
  }
}

class WorkletAudioPlayer extends ProductionWorkletAudioPlayer {
  constructor(preparation?: ConstructorParameters<typeof ProductionWorkletAudioPlayer>[0]) {
    super(preparation, new TestRefill())
  }
}

function track(id: string, outputStart = 0, sourceEnd = 5): Track {
  return {
    id,
    name: id,
    volume: 1,
    muted: false,
    solo: false,
    color: '#fff',
    effects: [],
    clips: [
      {
        id: `clip-${id}`,
        trackId: id,
        audioSourceId: SOURCE_ID,
        sourceStart: 0,
        sourceEnd,
        outputStart,
        gain: 1,
        muted: false,
        effects: [],
      },
    ],
  }
}

function acknowledgePrefill(node: FakeNode): void {
  const pcm = node.port.messages.filter(({ message }) => message.type === 'pcm')
  const generation = pcm[0]!.message.generation as number
  const acceptedFrames = pcm.reduce(
    (total, { message }) => total + (message.channels as Float32Array[])[0].length,
    0,
  )
  node.port.onmessage?.({
    data: { type: 'depth', generation, queuedFrames: acceptedFrames, acceptedFrames },
  } as MessageEvent)
}

function sentPcmFrames(node: FakeNode): number {
  return node.port.messages
    .filter(({ message }) => message.type === 'pcm')
    .reduce((total, { message }) => total + (message.channels as Float32Array[])[0].length, 0)
}

function provider(): AudioSampleProvider {
  return {
    audioSourceId: SOURCE_ID,
    format: 'f32-planar',
    sampleRate: 48_000,
    channels: 1,
    frameCount: 48_000 * 10,
    readFrames: vi.fn(async (startFrame, frameCount) => ({
      startFrame,
      frameCount,
      channels: [new Float32Array(frameCount)],
    })),
  }
}

describe('WorkletAudioPlayer bounded scheduling', () => {
  beforeEach(() => {
    FakeNode.instances = []
    FakeContext.instances = []
    FakePort.autoAcknowledge = true
    vi.stubGlobal('AudioContext', FakeContext)
    vi.stubGlobal('AudioWorkletNode', FakeNode)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:worklet')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(() => 1),
    )
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
  })

  afterEach(() => vi.unstubAllGlobals())

  it('releases each obsolete control port when rebuilding paused tracks', async () => {
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one'), track('two')])
    await player.play()
    player.pause()
    for (let i = 1; i <= 3; i++) {
      const previous = FakeNode.instances.slice(-2)
      player.seekTo(i)
      for (const { port } of previous) {
        expect(port.messages[port.messages.length - 1].message.type).toBe('close-refill')
        expect(port.onmessage).toBeNull()
        expect(port.close).toHaveBeenCalledOnce()
      }
      await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(2 * (i + 1)))
    }
    await player.destroy()
    for (const { port } of FakeNode.instances) expect(port.close).toHaveBeenCalledOnce()
  })

  it('awaits normalized PCM, seeks in processed time, and updates gain without preparing again', async () => {
    const samples = provider()
    const prepare = vi.fn(async () => samples)
    const dispose = vi.fn(async () => {})
    const player = new WorkletAudioPlayer({ retainTracks: async () => {}, prepare, dispose })
    const original = {
      ...track('normalized'),
      effects: [
        {
          id: 'norm',
          type: 'normalize' as const,
          enabled: true,
          params: { targetLufs: -16, truePeakDbtp: -1.5, loudnessRange: 7 },
        },
      ],
    }
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([original])
    await player.play()
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(samples.readFrames).toHaveBeenCalledWith(0, 4096, expect.any(AbortSignal))
    player.setTracks([{ ...original, gainDb: 6, volume: 0.5 }])
    expect(prepare).toHaveBeenCalledTimes(1)
    const gain = FakeNode.instances[0].connect.mock.calls[0][0]
    expect(gain.gain.value).toBeCloseTo(0.5 * 10 ** (6 / 20))
    player.seekTo(3)
    await vi.waitFor(() =>
      expect(samples.readFrames).toHaveBeenCalledWith(144000, 4096, expect.any(AbortSignal)),
    )
    await player.destroy()
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('never attaches obsolete normalization after an edit or destruction', async () => {
    let resolve!: (provider: AudioSampleProvider) => void
    const pending = new Promise<AudioSampleProvider>((done) => {
      resolve = done
    })
    const prepare = vi.fn(() => pending)
    const retainTracks = vi.fn(async (_ids: readonly string[]) => {})
    const player = new WorkletAudioPlayer({ retainTracks, prepare, dispose: async () => {} })
    const original = {
      ...track('normalized'),
      effects: [
        {
          id: 'norm',
          type: 'normalize' as const,
          enabled: true,
          params: { targetLufs: -16, truePeakDbtp: -1.5, loudnessRange: 7 },
        },
      ],
    }
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([original])
    const playing = player.play()
    await vi.waitFor(() => expect(prepare).toHaveBeenCalled())
    player.setTracks([{ ...original, effects: [] }])
    expect(retainTracks).toHaveBeenLastCalledWith([])
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(1))
    const obsolete = provider()
    resolve(obsolete)
    await playing
    expect(obsolete.readFrames).not.toHaveBeenCalled()
    expect(FakeNode.instances).toHaveLength(1)
    await player.destroy()
  })

  it('rejects processed read failures and disposes while normalization is pending', async () => {
    const failed = provider()
    vi.mocked(failed.readFrames).mockRejectedValue(new Error('processed read failed'))
    const player = new WorkletAudioPlayer({
      retainTracks: async () => {},
      prepare: async () => failed,
      dispose: async () => {},
    })
    const normalized = {
      ...track('normalized'),
      effects: [
        {
          id: 'norm',
          type: 'normalize' as const,
          enabled: true,
          params: { targetLufs: -16, truePeakDbtp: -1.5, loudnessRange: 7 },
        },
      ],
    }
    player.setTracks([normalized])
    await expect(player.play()).rejects.toThrow('processed read failed')
    await player.destroy()
    let resolve!: (samples: AudioSampleProvider) => void
    const prepare = vi.fn(
      () =>
        new Promise<AudioSampleProvider>((done) => {
          resolve = done
        }),
    )
    const dispose = vi.fn(async () => {})
    const pendingPlayer = new WorkletAudioPlayer({ retainTracks: async () => {}, prepare, dispose })
    pendingPlayer.setTracks([normalized])
    const playing = pendingPlayer.play()
    await vi.waitFor(() => expect(prepare).toHaveBeenCalled())
    await pendingPlayer.destroy()
    const late = provider()
    resolve(late)
    await playing
    expect(late.readFrames).not.toHaveBeenCalled()
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('surfaces preparation failure without creating a dry queue', async () => {
    const player = new WorkletAudioPlayer({
      retainTracks: async () => {},
      prepare: async () => {
        throw new Error('failed preparation')
      },
      dispose: async () => {},
    })
    player.setTracks([
      {
        ...track('normalized'),
        effects: [
          {
            id: 'norm',
            type: 'normalize' as const,
            enabled: true,
            params: { targetLufs: -16, truePeakDbtp: -1.5, loudnessRange: 7 },
          },
        ],
      },
    ])
    await expect(player.play()).rejects.toThrow('failed preparation')
    expect(FakeNode.instances).toHaveLength(0)
    expect(player.isPlaying()).toBe(false)
    await player.destroy()
  })

  it.each([false, true])(
    'settles paused prefill after delayed consumption acknowledgement (read failure: %s)',
    async (failRead) => {
      const player = new WorkletAudioPlayer()
      const samples = provider()
      await player.registerAudioSource(SOURCE_ID, samples)
      player.setTracks([track('one', 0, 13.5)])
      await player.play()
      const node = FakeNode.instances[0]
      const generation = node.port.messages.find(({ message }) => message.type === 'flush')!.message
        .generation as number
      FakePort.autoAcknowledge = false
      node.port.setQueuedFrames(generation, 71999)
      node.port.onmessage?.({
        data: { type: 'need-data', generation, queuedFrames: 71999 },
      } as MessageEvent)
      // Pause/resume while that refill still has provider reads and acknowledgements in flight.
      player.pause()
      let resumed = false
      let resumeError: unknown
      const resume = player
        .play()
        .then(() => {
          resumed = true
        })
        .catch((error) => {
          resumeError = error
        })
      try {
        await vi.waitFor(() => expect(sentPcmFrames(node)).toBe(120001))
        // The processor consumed1000frames between the olddepth and accepting the lastPCM.
        // 95000 is above REFILL, so a paused processor will never send another need-data.
        const readError = new Error('PCM cache read failed')
        if (failRead) vi.mocked(samples.readFrames).mockRejectedValue(readError)
        node.port.onmessage?.({
          data: { type: 'depth', generation, queuedFrames: 95000, acceptedFrames: 120001 },
        } as MessageEvent)
        if (failRead) {
          await vi.waitFor(() => expect(resumeError).toMatchObject({ message: readError.message }))
          expect(player.isPlaying()).toBe(false)
          return
        }
        await vi.waitFor(() => expect(sentPcmFrames(node)).toBe(121001))
        expect(resumed).toBe(false)
        node.port.onmessage?.({
          data: { type: 'depth', generation, queuedFrames: 96000, acceptedFrames: 121001 },
        } as MessageEvent)
        await vi.waitFor(() => expect(resumed).toBe(true))
        expect(node.port.messages.filter(({ message }) => message.type === 'play')).toHaveLength(2)
      } finally {
        await player.destroy()
        await resume
      }
    },
  )

  it('does not revive an older play intent after pause and resume during context resume', async () => {
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    await player.play()
    player.pause()
    const context = FakeContext.instances[0]
    context.state = 'suspended'
    let release!: () => void
    context.resume.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    const first = player.play()
    await vi.waitFor(() => expect(context.resume).toHaveBeenCalledTimes(1))
    const releaseFirst = release
    player.pause()
    const second = player.play()
    await vi.waitFor(() => expect(context.resume).toHaveBeenCalledTimes(2))
    releaseFirst()
    await first
    const node = FakeNode.instances[0]
    expect(node.port.messages.filter(({ message }) => message.type === 'play')).toHaveLength(1)
    release()
    await second
    expect(node.port.messages.filter(({ message }) => message.type === 'play')).toHaveLength(2)
    await player.destroy()
  })

  it('ignores a previous start acknowledgement delivered after a new play command', async () => {
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    await player.play()
    const node = FakeNode.instances[0]
    const context = FakeContext.instances[0]
    const generation = node.port.messages.find(({ message }) => message.type === 'flush')!.message
      .generation
    const previousStart = node.port.messages.find(({ message }) => message.type === 'play')!.message
      .startId
    player.pause()
    await player.play()
    node.port.onmessage?.({
      data: { type: 'started', generation, startId: previousStart },
    } as MessageEvent)
    context.currentTime = 2
    expect(player.getCurrentTime()).toBe(0)
    const currentStart = node.port.messages
      .filter(({ message }) => message.type === 'play')
      .slice(-1)[0]!.message.startId
    node.port.onmessage?.({
      data: { type: 'started', generation, startId: currentStart },
    } as MessageEvent)
    context.currentTime = 2.25
    expect(player.getCurrentTime()).toBe(0.25)
    await player.destroy()
  })

  it('freezes paused wall time before resume callbacks and asynchronous prefill', async () => {
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    await player.play()
    const context = FakeContext.instances[0]
    const node = FakeNode.instances[0]
    const generation = node.port.messages.find(({ message }) => message.type === 'flush')!.message
      .generation
    context.currentTime = 10
    node.port.onmessage?.({
      data: {
        type: 'started',
        generation,
        startId: node.port.messages.filter(({ message }) => message.type === 'play').slice(-1)[0]!
          .message.startId,
      },
    } as MessageEvent)
    context.currentTime = 11
    player.pause()
    expect(player.getCurrentTime()).toBe(1)
    context.currentTime = 30
    const resumedTimes: number[] = []
    player.onPlayStateChange((playing) => {
      if (playing) resumedTimes.push(player.getCurrentTime())
    })
    const resume = player.play()
    node.port.onmessage?.({
      data: {
        type: 'started',
        generation,
        startId: node.port.messages.filter(({ message }) => message.type === 'play').slice(-1)[0]!
          .message.startId,
      },
    } as MessageEvent)
    context.currentTime = 30.5
    expect(player.getCurrentTime()).toBe(1)
    await resume
    expect(resumedTimes).toEqual([1])
    context.currentTime = 31
    node.port.onmessage?.({
      data: {
        type: 'started',
        generation,
        startId: node.port.messages.filter(({ message }) => message.type === 'play').slice(-1)[0]!
          .message.startId,
      },
    } as MessageEvent)
    context.currentTime = 31.25
    expect(player.getCurrentTime()).toBe(1.25)
    await player.destroy()
  })

  it('resumes a consumed tail shorter than the original prefill target', async () => {
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one', 0, 1.5)])
    await player.play()
    const node = FakeNode.instances[0]
    const context = FakeContext.instances[0]
    const generation = node.port.messages.find(({ message }) => message.type === 'flush')!.message
      .generation as number
    node.port.onmessage?.({
      data: {
        type: 'started',
        generation,
        startId: node.port.messages.filter(({ message }) => message.type === 'play').slice(-1)[0]!
          .message.startId,
      },
    } as MessageEvent)
    // The processor has accepted the full1.5s plan, then consumed1s.
    node.port.setQueuedFrames(generation, 24000)
    node.port.onmessage?.({
      data: { type: 'depth', generation, queuedFrames: 24000, acceptedFrames: 72000 },
    } as MessageEvent)
    context.currentTime = 1
    player.pause()
    let resumed = false
    const resume = player.play().then(() => {
      resumed = true
    })
    try {
      await vi.waitFor(() => expect(resumed).toBe(true))
      expect(node.port.messages.filter(({ message }) => message.type === 'play')).toHaveLength(2)
    } finally {
      await player.destroy()
      await resume
    }
  })

  it('waits for every worklet prefill acknowledgement before posting play', async () => {
    FakePort.autoAcknowledge = false
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one'), track('two')])
    let settled = false
    const playback = player.play().then(() => {
      settled = true
    })
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(2))
    await vi.waitFor(() =>
      expect(
        FakeNode.instances.every((node) =>
          node.port.messages.some(({ message }) => message.type === 'pcm'),
        ),
      ).toBe(true),
    )
    await Promise.resolve()
    expect(settled).toBe(false)
    expect(
      FakeNode.instances.some((node) =>
        node.port.messages.some(({ message }) => message.type === 'play'),
      ),
    ).toBe(false)
    await player.destroy()
    await expect(playback).resolves.toBeUndefined()
  })

  it('releases every active queue only after each current generation acknowledges prefill', async () => {
    FakePort.autoAcknowledge = false
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one'), track('two')])
    const playback = player.play()
    await vi.waitFor(() =>
      expect(
        FakeNode.instances.filter((node) =>
          node.port.messages.some(({ message }) => message.type === 'pcm'),
        ),
      ).toHaveLength(2),
    )
    acknowledgePrefill(FakeNode.instances[0])
    await Promise.resolve()
    expect(
      FakeNode.instances.some((node) =>
        node.port.messages.some(({ message }) => message.type === 'play'),
      ),
    ).toBe(false)
    acknowledgePrefill(FakeNode.instances[1])
    await expect(playback).resolves.toBeUndefined()
    expect(
      FakeNode.instances.every((node) =>
        node.port.messages.some(({ message }) => message.type === 'play'),
      ),
    ).toBe(true)
    await player.destroy()
  })

  it('starts a finite short plan after its complete planned frame count is acknowledged', async () => {
    FakePort.autoAcknowledge = false
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('short', 0, 1)])
    const playback = player.play()
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(1))
    const node = FakeNode.instances[0]
    await vi.waitFor(() =>
      expect(
        node.port.messages
          .filter(({ message }) => message.type === 'pcm')
          .reduce(
            (total, { message }) => total + (message.channels as Float32Array[])[0].length,
            0,
          ),
      ).toBe(48_000),
    )
    acknowledgePrefill(node)
    await expect(playback).resolves.toBeUndefined()
    expect(node.port.messages.some(({ message }) => message.type === 'play')).toBe(true)
    await player.destroy()
  })

  it('ignores stale generation acknowledgements after a seek and posts play only to replacement queues', async () => {
    FakePort.autoAcknowledge = false
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    const playback = player.play()
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(1))
    const stale = FakeNode.instances[0]
    await vi.waitFor(() =>
      expect(stale.port.messages.some(({ message }) => message.type === 'pcm')).toBe(true),
    )
    player.seekTo(2)
    await expect(playback).resolves.toBeUndefined()
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(2))
    const replacement = FakeNode.instances[1]
    await vi.waitFor(() => expect(sentPcmFrames(replacement)).toBe(96_000))
    acknowledgePrefill(stale)
    await Promise.resolve()
    expect(stale.port.messages.some(({ message }) => message.type === 'play')).toBe(false)
    expect(replacement.port.messages.some(({ message }) => message.type === 'play')).toBe(false)
    acknowledgePrefill(replacement)
    await vi.waitFor(() =>
      expect(replacement.port.messages.some(({ message }) => message.type === 'play')).toBe(true),
    )
    await player.destroy()
  })

  it('cancels withheld prefill on structural rebuild without a late play post', async () => {
    FakePort.autoAcknowledge = false
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    const playback = player.play()
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(1))
    const stale = FakeNode.instances[0]
    player.setTracks([track('one'), track('two')])
    await expect(playback).resolves.toBeUndefined()
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(3))
    expect(stale.port.messages.some(({ message }) => message.type === 'play')).toBe(false)
    await vi.waitFor(() =>
      expect(FakeNode.instances.slice(1).every((node) => sentPcmFrames(node) === 96_000)).toBe(
        true,
      ),
    )
    for (const node of FakeNode.instances.slice(1)) acknowledgePrefill(node)
    await vi.waitFor(() =>
      expect(
        FakeNode.instances
          .slice(1)
          .every((node) => node.port.messages.some(({ message }) => message.type === 'play')),
      ).toBe(true),
    )
    await player.destroy()
  })

  it('cancels withheld prefill on destroy without posting play or rejecting publicly', async () => {
    FakePort.autoAcknowledge = false
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    const playback = player.play()
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(1))
    await player.destroy()
    await expect(playback).resolves.toBeUndefined()
    expect(FakeNode.instances[0].port.messages.some(({ message }) => message.type === 'play')).toBe(
      false,
    )
  })

  it('cancels play when destroyed while the initial worklet module is loading', async () => {
    let releaseModule: (() => void) | undefined
    class DelayedContext extends FakeContext {
      private firstModule = true
      audioWorklet = {
        addModule: vi.fn(() => {
          if (!this.firstModule) return Promise.resolve(undefined)
          this.firstModule = false
          return new Promise<undefined>((resolve) => {
            releaseModule = () => resolve(undefined)
          })
        }),
      }
    }
    vi.stubGlobal('AudioContext', DelayedContext)
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    const playback = player.play()
    await vi.waitFor(() => expect(releaseModule).toBeTypeOf('function'))
    const destruction = player.destroy()
    releaseModule!()
    await destruction
    await expect(playback).resolves.toBeUndefined()
    expect(FakeNode.instances).toHaveLength(0)
    expect(FakeContext.instances[0].close).toHaveBeenCalledTimes(1)
  })

  it('returns one destruction promise that settles only after the audio context closes', async () => {
    let releaseClose: (() => void) | undefined
    class DelayedCloseContext extends FakeContext {
      close = vi.fn(
        () =>
          new Promise<undefined>((resolve) => {
            releaseClose = () => resolve(undefined)
          }),
      )
    }
    vi.stubGlobal('AudioContext', DelayedCloseContext)
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    await player.play()

    let settled = false
    const destruction = player.destroy()
    void destruction.then(() => {
      settled = true
    })
    expect(player.destroy()).toBe(destruction)
    await Promise.resolve()
    expect(settled).toBe(false)

    releaseClose!()
    await destruction
    expect(FakeContext.instances[0].close).toHaveBeenCalledTimes(1)
  })

  it('waits for the initial worklet module before creating a seek replacement queue', async () => {
    FakePort.autoAcknowledge = false
    let releaseModule: (() => void) | undefined
    class DelayedContext extends FakeContext {
      audioWorklet = {
        addModule: vi.fn(
          () =>
            new Promise<undefined>((resolve) => {
              releaseModule = () => resolve(undefined)
            }),
        ),
      }
    }
    vi.stubGlobal('AudioContext', DelayedContext)
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    const initialPlay = player.play()
    await vi.waitFor(() => expect(releaseModule).toBeTypeOf('function'))
    player.seekTo(2)
    await Promise.resolve()
    expect(FakeNode.instances).toHaveLength(0)
    releaseModule!()
    await expect(initialPlay).resolves.toBeUndefined()
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(1))
    const replacement = FakeNode.instances[0]
    await vi.waitFor(() => expect(sentPcmFrames(replacement)).toBe(96_000))
    acknowledgePrefill(replacement)
    await vi.waitFor(() =>
      expect(replacement.port.messages.some(({ message }) => message.type === 'play')).toBe(true),
    )
    expect(player.getCurrentTime()).toBe(2)
    await player.destroy()
  })

  it('waits for the initial worklet module before applying structural tracks', async () => {
    FakePort.autoAcknowledge = false
    let releaseModule: (() => void) | undefined
    class DelayedContext extends FakeContext {
      audioWorklet = {
        addModule: vi.fn(
          () =>
            new Promise<undefined>((resolve) => {
              releaseModule = () => resolve(undefined)
            }),
        ),
      }
    }
    vi.stubGlobal('AudioContext', DelayedContext)
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    const playback = player.play()
    await vi.waitFor(() => expect(releaseModule).toBeTypeOf('function'))
    player.setTracks([track('one'), track('two')])
    await Promise.resolve()
    expect(FakeNode.instances).toHaveLength(0)
    releaseModule!()
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(2))
    await vi.waitFor(() =>
      expect(FakeNode.instances.every((node) => sentPcmFrames(node) === 96_000)).toBe(true),
    )
    for (const node of FakeNode.instances) acknowledgePrefill(node)
    await expect(playback).resolves.toBeUndefined()
    expect(
      FakeNode.instances.every((node) =>
        node.port.messages.some(({ message }) => message.type === 'play'),
      ),
    ).toBe(true)
    await player.destroy()
  })

  it('retries worklet initialization only after a rejected module load is cleaned up', async () => {
    let attempts = 0
    class FlakyContext extends FakeContext {
      audioWorklet = {
        addModule: vi.fn(async () => {
          attempts++
          if (attempts === 1) throw new Error('module load failed')
          return undefined
        }),
      }
    }
    vi.stubGlobal('AudioContext', FlakyContext)
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    await expect(player.play()).rejects.toThrow('module load failed')
    await player.play()
    expect(attempts).toBe(2)
    expect(FakeNode.instances).toHaveLength(1)
    await player.destroy()
  })

  it('cancels withheld prefill when paused without posting play', async () => {
    FakePort.autoAcknowledge = false
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    const playback = player.play()
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(1))
    player.pause()
    await expect(playback).resolves.toBeUndefined()
    expect(FakeNode.instances[0].port.messages.some(({ message }) => message.type === 'play')).toBe(
      false,
    )
    await player.destroy()
  })

  it('shares one source provider while keeping a bounded queue per track', async () => {
    const player = new WorkletAudioPlayer()
    const samples = provider()
    await player.registerAudioSource(SOURCE_ID, samples)
    player.setTracks([track('one'), track('two')])
    await player.play()
    expect(FakeNode.instances).toHaveLength(2)
    for (const node of FakeNode.instances) {
      const pcm = node.port.messages.filter(({ message }) => message.type === 'pcm')
      const queued = pcm.reduce(
        (sum, { message }) => sum + (message.channels as Float32Array[])[0].length,
        0,
      )
      expect(queued).toBe(96_000)
      expect(
        Math.max(...pcm.map(({ message }) => (message.channels as Float32Array[])[0].length)),
      ).toBeLessThanOrEqual(4096)
      expect(node.port.messages.some(({ message }) => message.type === 'play')).toBe(true)
    }
    expect(samples.readFrames).toHaveBeenCalled()
    expect(player.getDiagnostics().maximumReadFrames).toBeLessThanOrEqual(4096)
    await player.destroy()
  })

  it('refills from a low watermark back toward the two-second target in useful chunks', async () => {
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    await player.play()
    const node = FakeNode.instances[0]
    const generation = node.port.messages.find(({ message }) => message.type === 'flush')!.message
      .generation as number
    const before = node.port.messages.length
    ;(node.port as FakePort).setQueuedFrames(generation, 71_999)
    node.port.onmessage?.({
      data: { type: 'need-data', generation, queuedFrames: 71_999, acceptedFrames: 96_000 },
    } as MessageEvent)
    await vi.waitFor(() =>
      expect(
        node.port.messages
          .slice(before)
          .filter(({ message }) => message.type === 'pcm')
          .reduce(
            (frames, { message }) => frames + (message.channels as Float32Array[])[0].length,
            0,
          ),
      ).toBe(24_001),
    )
    const firstRefill = node.port.messages
      .slice(before)
      .find(({ message }) => message.type === 'pcm')!.message
    expect((firstRefill.channels as Float32Array[])[0]).toHaveLength(4096)
    await player.destroy()
  })

  it('starts replacement queues when tracks change during playback', async () => {
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    await player.play()
    player.setTracks([track('one'), track('two', 1)])
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(3))
    for (const node of FakeNode.instances.slice(1)) {
      expect(node.port.messages.some(({ message }) => message.type === 'play')).toBe(true)
    }
    await player.destroy()
  })

  it('renders multi-source PCM through the real block renderer with raw child controls', async () => {
    const childId = '00000000-0000-4000-8000-000000000002' as AudioSourceId
    const master = track('master', 0, 1),
      child = track('child', 0, 1)
    master.mixLink = { stemTrackIds: ['child'] }
    master.clips[0].sourceOverrides = [
      { id: 'o', sourceStart: 0.25, sourceEnd: 0.75, stemTrackIds: ['child'] },
    ]
    master.clips[0].gain = 0.5
    child.muted = true
    child.solo = true
    child.volume = 0
    child.clips[0].audioSourceId = childId
    child.clips[0].muted = true
    child.clips[0].gain = 0
    child.clips[0].redactions = [{ id: 'r', sourceStart: 0, sourceEnd: 1 }]
    const sources = new Map<AudioSourceId, AudioSampleProvider>(
      [SOURCE_ID, childId].map((id) => [
        id,
        {
          ...provider(),
          audioSourceId: id,
          readFrames: async (startFrame: number, frameCount: number) => ({
            startFrame,
            frameCount,
            channels: [new Float32Array(frameCount).fill(id === SOURCE_ID ? 0.2 : 0.8)],
          }),
        },
      ]),
    )
    const plan = renderPlans.buildAudioRenderPlan([master, child], 'timeline')
    const [pcm] = await renderTrackBlock(
      plan.tracks[0],
      0,
      48000,
      sources,
      new AbortController().signal,
    )
    for (const frame of [0, 11999, 36000, 47999]) expect(pcm[frame]).toBeCloseTo(0.1)
    for (const frame of [12000, 24000, 35999]) expect(pcm[frame]).toBeCloseTo(0.4)
  })

  it('rebuilds when a Mix link changes without changing clip arrays and schedules only the parent', async () => {
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    const master = track('master'),
      child = track('child')
    player.setTracks([master, child])
    await player.play()
    expect(FakeNode.instances).toHaveLength(2)
    player.setTracks([{ ...master, mixLink: { stemTrackIds: ['child'] } }, child])
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(3))
    player.setTracks([
      {
        ...master,
        mixLink: { stemTrackIds: ['child'] },
        clips: [
          {
            ...master.clips[0],
            sourceOverrides: [
              { id: 'override', sourceStart: 0, sourceEnd: 1, stemTrackIds: ['child'] },
            ],
          },
        ],
      },
      child,
    ])
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(4))
    await player.destroy()
  })

  it('applies track-volume changes without rebuilding worklet queues', async () => {
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    const original = track('one')
    const createGain = vi.spyOn(FakeContext.prototype, 'createGain')
    player.setTracks([original])
    player.setTracks([{ ...original, volume: 0.7 }])
    await player.play()
    expect(createGain.mock.results[0].value.gain.value).toBe(0.7)
    const node = FakeNode.instances[0]
    const build = vi.spyOn(renderPlans, 'buildAudioRenderPlan')
    player.setTracks([{ ...original, volume: 0.25 }])
    expect(build).not.toHaveBeenCalled()
    build.mockRestore()
    await Promise.resolve()
    expect(FakeNode.instances).toHaveLength(1)
    expect(node.connect).toHaveBeenCalledTimes(1)
    expect(createGain.mock.results[0].value.gain.value).toBe(0.25)
    player.seekTo(1)
    await vi.waitFor(() => expect(createGain).toHaveBeenCalledTimes(2))
    expect(createGain.mock.results[1].value.gain.value).toBe(0.25)
    createGain.mockRestore()
    await player.destroy()
  })

  it('renders edited overlap with unity worklet gain and keeps timeline mode silence', async () => {
    const player = new WorkletAudioPlayer()
    const samples = provider()
    samples.readFrames = vi.fn(async (startFrame, frameCount) => ({
      startFrame,
      frameCount,
      channels: [new Float32Array(frameCount).fill(0.5)],
    }))
    await player.registerAudioSource(SOURCE_ID, samples)
    const original = track('fade', 0, 2)
    original.clips[0].gain = 0.5
    original.clips[0].redactions = [
      {
        id: 'r',
        sourceStart: 0.8,
        sourceEnd: 1.04,
        crossfade: { enabled: true, durationMs: 30, curve: 'linear' },
      },
    ]
    player.setTracks([original])
    player.setPlaybackMode('edited')
    expect(player.getDuration()).toBe(1.73)
    await player.play()
    const messages = FakeNode.instances[0].port.messages.filter(
      ({ message }) => message.type === 'pcm',
    )
    const rendered = messages.flatMap(({ message }) =>
      Array.from((message.channels as Float32Array[])[0]),
    )
    expect(rendered).toHaveLength(83040)
    expect(messages.every(({ message }) => message.gain === 1)).toBe(true)
    // A constant source under linear overlap must remain constant, including clip gain exactly once.
    expect(Math.max(...rendered.slice(36960, 38400))).toBeCloseTo(0.25, 6)
    expect(Math.min(...rendered.slice(36960, 38400))).toBeCloseTo(0.25, 6)
    player.setPlaybackMode('timeline')
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(2))
    await vi.waitFor(() => expect(sentPcmFrames(FakeNode.instances[1])).toBe(96000))
    const timeline = FakeNode.instances[1].port.messages
      .filter(({ message }) => message.type === 'pcm')
      .flatMap(({ message }) => Array.from((message.channels as Float32Array[])[0]))
    expect(player.getDuration()).toBe(2)
    expect(timeline[40000]).toBe(0)
    expect(timeline[50000]).toBe(0.25)
    expect(FakeNode.instances[0].disconnect).toHaveBeenCalledOnce()
    await player.destroy()
  })

  it('rejects caches that are not the 48 kHz processing format', async () => {
    const player = new WorkletAudioPlayer()
    await expect(
      player.registerAudioSource(SOURCE_ID, { ...provider(), sampleRate: 44_100 }),
    ).rejects.toThrow('48000')
  })

  it('rejects an AudioContext that cannot honor the 48 kHz project rate', async () => {
    class WrongRateContext extends FakeContext {
      sampleRate = 44_100
    }
    vi.stubGlobal('AudioContext', WrongRateContext)
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    await expect(player.play()).rejects.toThrow('48000 Hz')
  })

  it('aborts old provider reads and replaces queues on seek', async () => {
    const player = new WorkletAudioPlayer()
    const samples = provider()
    const signals: AbortSignal[] = []
    const originalRead = samples.readFrames
    samples.readFrames = vi.fn((start, count, signal) => {
      signals.push(signal)
      return originalRead(start, count, signal)
    })
    await player.registerAudioSource(SOURCE_ID, samples)
    player.setTracks([track('one')])
    await player.play()
    const oldSignal = signals[0]
    player.seekTo(3)
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(2))
    expect(oldSignal.aborted).toBe(true)
    expect(player.getCurrentTime()).toBe(3)
    await player.destroy()
  })

  it('resumes only the newest queue after rapid seeks while playing', async () => {
    const player = new WorkletAudioPlayer()
    await player.registerAudioSource(SOURCE_ID, provider())
    player.setTracks([track('one')])
    await player.play()
    player.seekTo(1)
    player.seekTo(2)
    await vi.waitFor(() => expect(FakeNode.instances).toHaveLength(2))
    const replacement = FakeNode.instances[FakeNode.instances.length - 1]
    await vi.waitFor(() =>
      expect(replacement.port.messages.some(({ message }) => message.type === 'play')).toBe(true),
    )
    expect(player.isPlaying()).toBe(true)
    expect(player.getCurrentTime()).toBe(2)
    await player.destroy()
  })

  it('keeps the latest seek playing when it aborts the initial play prefill', async () => {
    const player = new WorkletAudioPlayer()
    const samples = provider()
    let reads = 0
    samples.readFrames = vi.fn((startFrame, frameCount, signal) => {
      reads++
      if (reads === 1) {
        return new Promise<never>((_resolve, reject) =>
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('aborted', 'AbortError')),
            { once: true },
          ),
        )
      }
      return Promise.resolve({
        startFrame,
        frameCount,
        channels: [new Float32Array(frameCount)],
      })
    })
    await player.registerAudioSource(SOURCE_ID, samples)
    player.setTracks([track('one')])
    const initialPlay = player.play()
    await vi.waitFor(() => expect(samples.readFrames).toHaveBeenCalledTimes(1))
    player.seekTo(2)
    await expect(initialPlay).resolves.toBeUndefined()
    await vi.waitFor(() => {
      const latest = FakeNode.instances[FakeNode.instances.length - 1]
      expect(latest.port.messages.some(({ message }) => message.type === 'play')).toBe(true)
    })
    expect(player.isPlaying()).toBe(true)
    expect(player.getCurrentTime()).toBe(2)
    await player.destroy()
  })

  it('preserves timeline position through adapter mode and crossfade changes during delayed prefill', async () => {
    FakePort.autoAcknowledge = false
    const raw = new WorkletAudioPlayer()
    const player = new PlaybackTimelineAdapter(raw)
    const samples = provider()
    const pending: { signal: AbortSignal; release: () => void; startFrame: number }[] = []
    let holdReads = true
    samples.readFrames = vi.fn((startFrame, frameCount, signal) => {
      const chunk = { startFrame, frameCount, channels: [new Float32Array(frameCount).fill(0.375)] }
      if (!holdReads) return Promise.resolve(chunk)
      return new Promise<AudioSampleChunk>((resolve, reject) => {
        pending.push({ signal, startFrame, release: () => resolve(chunk) })
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), {
          once: true,
        })
      })
    })
    const withDuration = (durationMs: number): Track => {
      const value = track('fade')
      value.clips[0].redactions = [
        {
          id: 'r',
          sourceStart: 0.8,
          sourceEnd: 1.04,
          crossfade: { enabled: true, durationMs, curve: 'linear' },
        },
      ]
      return value
    }
    await player.registerAudioSource(SOURCE_ID, samples)
    player.setTracks([withDuration(30)])
    player.setPlaybackMode('edited')
    player.seekTo(1.5)
    const initialPlay = player.play()
    try {
      await vi.waitFor(() => expect(pending).toHaveLength(1))
      expect(raw.getCurrentTime()).toBeCloseTo(1.23, 8)
      player.setPlaybackMode('timeline')
      await vi.waitFor(() => expect(pending).toHaveLength(2))
      expect(pending[0].signal.aborted).toBe(true)
      expect(player.getCurrentTime()).toBe(1.5)
      player.setTracks([withDuration(80)])
      player.setPlaybackMode('edited')
      player.setPlaybackMode('timeline')
      player.setTracks([withDuration(60)])
      player.setPlaybackMode('edited')
      await vi.waitFor(() => expect(pending).toHaveLength(3))
      const newestRead = pending[pending.length - 1]
      expect(pending.slice(0, -1).every(({ signal }) => signal.aborted)).toBe(true)
      expect(newestRead.signal.aborted).toBe(false)
      expect(newestRead.startFrame).toBe(72000)
      expect(player.getCurrentTime()).toBe(1.5)
      expect(raw.getCurrentTime()).toBeCloseTo(1.2, 8)
      expect(player.getOutputDuration()).toBe(4.7)
      expect(player.getDuration()).toBe(5)
      const latest = FakeNode.instances[FakeNode.instances.length - 1]
      const staleNodes = FakeNode.instances.slice(0, -1)
      holdReads = false
      for (const read of pending) read.release()
      await expect(initialPlay).resolves.toBeUndefined()
      await vi.waitFor(() => expect(sentPcmFrames(latest)).toBe(96000))
      for (const stale of staleNodes) {
        const generation = stale.port.messages.find(({ message }) => message.type === 'flush')!
          .message.generation
        stale.port.onmessage?.({
          data: { type: 'depth', generation, queuedFrames: 96000, acceptedFrames: 96000 },
        } as MessageEvent)
        expect(sentPcmFrames(stale)).toBe(0)
        expect(stale.disconnect).toHaveBeenCalledOnce()
      }
      expect(
        FakeNode.instances.every(
          (node) => !node.port.messages.some(({ message }) => message.type === 'play'),
        ),
      ).toBe(true)
      acknowledgePrefill(latest)
      await vi.waitFor(() =>
        expect(latest.port.messages.filter(({ message }) => message.type === 'play')).toHaveLength(
          1,
        ),
      )
      expect(
        staleNodes.every(
          (node) => !node.port.messages.some(({ message }) => message.type === 'play'),
        ),
      ).toBe(true)
      expect(player.isPlaying()).toBe(true)
      expect(player.getCurrentTime()).toBe(1.5)
      const generation = latest.port.messages.find(({ message }) => message.type === 'flush')!
        .message.generation
      expect(
        latest.port.messages
          .filter(({ message }) => message.type === 'pcm')
          .every(({ message }) => message.generation === generation),
      ).toBe(true)
    } finally {
      await player.destroy()
      await initialPlay
    }
  })

  it('discards delayed provider work across a rapid seek stress run', async () => {
    const player = new WorkletAudioPlayer()
    const samples = provider()
    await player.registerAudioSource(SOURCE_ID, samples)
    player.setTracks([track('one')])
    await player.play()
    const signals: AbortSignal[] = []
    samples.readFrames = vi.fn(
      (startFrame, frameCount, signal) =>
        new Promise<AudioSampleChunk>((resolve, reject) => {
          signals.push(signal)
          const timer = setTimeout(
            () =>
              resolve({
                startFrame,
                frameCount,
                channels: [new Float32Array(frameCount)],
              }),
            10,
          )
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer)
              reject(new DOMException('aborted', 'AbortError'))
            },
            { once: true },
          )
        }),
    )
    player.seekTo(0.25)
    await vi.waitFor(() => expect(samples.readFrames).toHaveBeenCalled())
    for (let time = 2; time <= 10; time++) player.seekTo(time / 4)
    await vi.waitFor(
      () => {
        const latest = FakeNode.instances[FakeNode.instances.length - 1]
        expect(latest.port.messages.some(({ message }) => message.type === 'play')).toBe(true)
      },
      { timeout: 1000 },
    )
    const replacements = FakeNode.instances.slice(1)
    expect(
      replacements
        .slice(0, -1)
        .every((node) => !node.port.messages.some(({ message }) => message.type === 'play')),
    ).toBe(true)
    expect(signals.some((signal) => signal.aborted)).toBe(true)
    expect(player.getCurrentTime()).toBe(2.5)
    expect(player.getDiagnostics().underruns).toBe(0)
    await player.destroy()
  })

  it('pads a short EOF provider read with silence to preserve output timing', async () => {
    const player = new WorkletAudioPlayer()
    const samples = provider()
    samples.readFrames = vi.fn(async (startFrame, frameCount) => ({
      startFrame,
      frameCount: Math.floor(frameCount / 2),
      channels: [new Float32Array(Math.floor(frameCount / 2)).fill(0.5)],
    }))
    await player.registerAudioSource(SOURCE_ID, samples)
    player.setTracks([track('one')])
    await player.play()
    const firstPcm = FakeNode.instances[0].port.messages.find(
      ({ message }) => message.type === 'pcm',
    )!.message
    const channel = (firstPcm.channels as Float32Array[])[0]
    expect(channel).toHaveLength(4096)
    expect(channel[0]).toBe(0.5)
    expect(channel[4095]).toBe(0)
    await player.destroy()
  })
})
