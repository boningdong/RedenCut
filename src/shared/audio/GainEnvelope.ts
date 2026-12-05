import type { CrossfadeCurve } from './CrossfadeTypes'
import { clipFadeGain, type ClipFadeCurve } from './ClipFadeCurve'

interface FrameFade {
  frameCount: number
  curve: ClipFadeCurve
}

export type GainEnvelope = (
  | { kind: 'constant' }
  | {
      kind: 'fade'
      direction: 'in' | 'out'
      curve: CrossfadeCurve
      startOutputFrame: number
      frameCount: number
    }
) & {
  clipFades?: {
    clipStartOutputFrame: number
    clipFrameCount: number
    in?: FrameFade
    out?: FrameFade
  }
}

export function gainAtFrame(envelope: GainEnvelope, absoluteOutputFrame: number): number {
  const transitionGain = crossfadeGainAtFrame(envelope, absoluteOutputFrame)
  const fades = envelope.clipFades
  if (!fades) return transitionGain

  const clipFrame = absoluteOutputFrame - fades.clipStartOutputFrame
  const distanceFromEnd = fades.clipFrameCount - 1 - clipFrame
  const gainIn = fades.in
    ? clipFadeGain(clipFrame / Math.max(1, fades.in.frameCount - 1), fades.in.curve, 'in')
    : 1
  const gainOut = fades.out
    ? clipFadeGain(distanceFromEnd / Math.max(1, fades.out.frameCount - 1), fades.out.curve, 'out')
    : 1
  return transitionGain * gainIn * gainOut
}

function crossfadeGainAtFrame(envelope: GainEnvelope, absoluteOutputFrame: number): number {
  if (envelope.kind === 'constant') return 1
  const u = Math.max(
    0,
    Math.min(
      1,
      (absoluteOutputFrame - envelope.startOutputFrame) / Math.max(1, envelope.frameCount - 1),
    ),
  )
  if (envelope.curve === 'linear') return envelope.direction === 'in' ? u : 1 - u
  return envelope.direction === 'in' ? Math.sin((Math.PI * u) / 2) : Math.cos((Math.PI * u) / 2)
}
