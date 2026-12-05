import { rmsWindows } from './audioAnalysis'

export const sampleRate = 48_000
export const fadeSeconds = 3
const fadeFrames = fadeSeconds * sampleRate
const windows = [0, 1, 6, 11.5, 12.5]
const windowFrames = sampleRate / 2
const partFrames = sampleRate / 10
const minimumReferenceLevel = 0.012

function correlation(a: ArrayLike<number>, b: ArrayLike<number>, offset: number, stride: number) {
  let dot = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < a.length; i += stride) {
    const x = a[i]
    const y = b[i + offset] ?? 0
    dot += x * y
    aa += x * x
    bb += y * y
  }
  return aa > 0 && bb > 0 ? dot / Math.sqrt(aa * bb) : 0
}

export function alignMonitor(reference: Float32Array, recording: Float32Array) {
  // Find the unaffected speech in the middle independently of recorder padding.
  const middle = 6 * sampleRate
  const pattern = reference.subarray(middle, middle + sampleRate)
  const hop = 480
  const patternLevels = rmsWindows(pattern, hop)
  const recordingLevels = rmsWindows(recording, hop)
  let bestWindow = 0
  let bestEnvelope = 0
  for (let start = 0; start <= recordingLevels.length - patternLevels.length; start++) {
    const strength = correlation(patternLevels, recordingLevels, start, 1)
    if (strength > bestEnvelope) {
      bestEnvelope = strength
      bestWindow = start
    }
  }
  let bestSample = bestWindow * hop
  let strength = 0
  for (let shift = -2 * hop; shift <= 2 * hop; shift++) {
    const start = bestWindow * hop + shift
    const candidate = correlation(pattern, recording, start, 16)
    if (candidate > strength) {
      strength = candidate
      bestSample = start
    }
  }
  const offsetFrames = bestSample - middle
  const samples = new Float32Array(reference.length).fill(NaN)
  const alignPart = (start: number, length: number, minimumStrength = 0.94) => {
    const snippet = reference.subarray(start, start + partFrames)
    const center = offsetFrames + start
    const limit = 0.45 * sampleRate
    let localStrength = 0
    let match = center
    for (let frame = Math.max(0, center - limit); frame <= center + limit; frame++) {
      const candidate = correlation(snippet, recording, frame, 32)
      if (candidate > localStrength) {
        localStrength = candidate
        match = frame
      }
    }
    const audio = recording.subarray(Math.max(0, match), match + length)
    const complete = localStrength >= minimumStrength && audio.length === length
    if (complete) samples.set(audio, start)
    return {
      seconds: start / sampleRate,
      offsetFrames: match - start,
      strength: localStrength,
      complete,
    }
  }
  // Short stretches are aligned separately because the monitor can insert silence
  // even between adjacent parts of a dry pass. Record every match and its quality.
  const alignedWindows = windows.map((seconds) => {
    const start = seconds * sampleRate
    const parts = []
    for (let offset = 0; offset < windowFrames; offset += partFrames) {
      const frame = start + offset
      const [level] = rmsWindows(reference.subarray(frame, frame + partFrames), partFrames)
      if (level >= minimumReferenceLevel) parts.push(alignPart(frame, partFrames))
    }
    return { seconds, parts }
  })
  const tailStart = 13.15 * sampleRate
  // The rapidly falling gain near the end shapes the correlation reference itself.
  // Use this tail only for timing; the gain checks use the stronger match above.
  const tail = alignPart(tailStart, reference.length - tailStart, 0.9)
  return {
    offsetFrames,
    strength,
    alignedWindows,
    tail,
    samples,
    after: recording.subarray(tail.offsetFrames + reference.length),
  }
}

export function expectedLinearFade(dry: Float32Array, head: boolean, tail: boolean) {
  return dry.map((sample, frame) => {
    const inGain = head ? Math.min(1, frame / (fadeFrames - 1)) : 1
    const outGain = tail ? Math.min(1, (dry.length - 1 - frame) / (fadeFrames - 1)) : 1
    return sample * inGain * outGain
  })
}

export function compareClipAudio(dry: Float32Array, expected: Float32Array, heard: Float32Array) {
  const levels = (audio: Float32Array, start: number) =>
    rmsWindows(audio.subarray(start, start + windowFrames), partFrames)
  return windows.map((seconds) => {
    const start = seconds * sampleRate
    const reference = levels(dry, start)
    const target = levels(expected, start)
    const observed = levels(heard, start)
    const matching = reference
      .map((level, index) =>
        level >= minimumReferenceLevel && Number.isFinite(observed[index]) ? index : -1,
      )
      .filter((index) => index >= 0)
    const level = (values: number[]) =>
      Math.sqrt(matching.reduce((sum, index) => sum + values[index] ** 2, 0) / matching.length)
    const referenceRms = level(reference)
    const expectedRms = level(target)
    const observedRms = level(observed)
    return {
      seconds,
      matchedParts: matching.length,
      referenceRms,
      expectedRms,
      observedRms,
      expectedRatio: expectedRms / referenceRms,
      observedRatio: observedRms / referenceRms,
    }
  })
}

export function lastAudibleWindow(samples: Float32Array) {
  const levels = rmsWindows(samples, 480)
  for (let index = levels.length - 1; index >= 0; index--) {
    if (levels[index] > 0.003) return index * 480
  }
  return -1
}
