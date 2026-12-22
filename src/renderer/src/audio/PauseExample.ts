import { rate } from '@shared/ClipTime'
import { getAudioPlayerInstance } from '@shared/PlayerTypes'
import type { Track } from '@shared/ProjectTypes'
import type { RendererSession } from '@shared/session.types'
import { buildAudioRenderPlan } from '@shared/audio/AudioRenderPlanBuilder'
import { renderTrackBlock } from '@shared/audio/TrackBlockRenderer'
import type { FrameRange } from '../domain/PauseEdits'
import { ContinuousPcmSampleProvider } from './samples/ContinuousPcmSampleProvider'

/** Schedule bounded blocks so Original retains even the room tone below the threshold. */
export async function playPauseExample(
  session: RendererSession,
  tracks: Track[],
  cut: FrameRange,
  edited: boolean,
  signal: AbortSignal,
) {
  getAudioPlayerInstance()?.pause()
  const context = new AudioContext({ sampleRate: rate })
  const close = () => {
    if (context.state !== 'closed') void context.close()
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    await context.resume()
    const providers = new Map(
      session.sources.map((source) => [
        source.id,
        new ContinuousPcmSampleProvider({
          ...source.cache,
          workspaceToken: session.workspaceToken,
        }),
      ]),
    )
    const plan = buildAudioRenderPlan(tracks, 'timeline')
    async function render(start: number, end: number) {
      const buffer = context.createBuffer(2, end - start, rate)
      for (const track of plan.tracks) {
        const channels = await renderTrackBlock(track, start, end - start, providers, signal, 2)
        const gain = track.volume * 10 ** ((track.gainDb ?? 0) / 20)
        for (let i = 0; i < 2; i++) {
          const output = buffer.getChannelData(i)
          for (let j = 0; j < output.length; j++) output[j] += channels[i][j] * gain
        }
      }
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      return source
    }
    const start = Math.max(0, cut.start - rate * 2)
    const end = Math.min(plan.durationFrames, cut.end + rate * 2)
    const spans = edited
      ? [
          [start, cut.start],
          [cut.end, end],
        ]
      : [[start, end]]
    let nextTime = 0
    const queued: Promise<void>[] = []
    const aborted = new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true }),
    )
    for (const [from, to] of spans) {
      for (let cursor = from; cursor < to; cursor += rate * 2) {
        if (queued.length === 3) await Promise.race([queued.shift()!, aborted])
        signal.throwIfAborted()
        const source = await render(cursor, Math.min(cursor + rate * 2, to))
        signal.throwIfAborted()
        queued.push(
          new Promise<void>((resolve) => {
            source.onended = () => resolve()
          }),
        )
        if (!nextTime) nextTime = context.currentTime + 0.05
        source.start(nextTime)
        nextTime += source.buffer!.duration
      }
    }
    await Promise.race([Promise.all(queued), aborted])
  } finally {
    signal.removeEventListener('abort', close)
    close()
  }
}
