import { AUDIO_RENDER_SAMPLE_RATE } from '@shared/audio/AudioRenderPlan'

export interface PlaybackTimeInput {
  relative: boolean
  milliseconds: number
}

export function parsePlaybackTimeInput(text: string): PlaybackTimeInput | null {
  const parts = /^([+-])?(?:(?:(\d+):)?(\d+):)?(\d+)(?:\.(\d{1,3}))?(s)?$/.exec(text.trim())
  if (!parts) return null

  const [, sign, hours, minutes, seconds, fraction = '', suffix] = parts
  if (minutes !== undefined && (suffix || Number(seconds) >= 60)) return null
  if (hours !== undefined && Number(minutes) >= 60) return null

  const milliseconds =
    (Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds)) * 1000 +
    Number(fraction.padEnd(3, '0'))
  if (!Number.isSafeInteger(milliseconds)) return null
  return { relative: sign !== undefined, milliseconds: sign === '-' ? -milliseconds : milliseconds }
}

export function resolvePlaybackTimeInput(
  input: PlaybackTimeInput,
  currentTime: number,
  duration: number,
): number | null {
  const seconds = input.milliseconds / 1000
  if (!input.relative) return seconds >= 0 && seconds <= duration ? seconds : null
  if (Math.abs(seconds) > duration) return null

  // Duration and entered offsets are exact in render frames. Check the live clock
  // against those bounds before adding, so decimal addition cannot move an endpoint
  // out of range and a genuinely out-of-range sub-frame position stays invalid.
  const sampleRate = AUDIO_RENDER_SAMPLE_RATE
  const offsetFrames = input.milliseconds * (sampleRate / 1000)
  const durationFrames = Math.round(duration * sampleRate)
  const latestStart = (durationFrames - offsetFrames) / sampleRate
  if (currentTime < -seconds || currentTime > latestStart) return null
  if (currentTime === latestStart) return duration

  const currentFrame = Math.round(currentTime * sampleRate)
  const subFrameTime = currentTime - currentFrame / sampleRate
  return (currentFrame + offsetFrames) / sampleRate + subFrameTime
}
