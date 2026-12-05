import { z } from 'zod'
import { CLIP_FADE_CURVES } from './audio/ClipFadeCurve'
export const CLIP_FADE_MIN_SECONDS = 0.05
export const CLIP_FADE_MAX_SECONDS = 10
export const CLIP_FADE_STEP_SECONDS = 0.05

export const ClipFadeSchema = z.strictObject({
  enabled: z.boolean(),
  durationSeconds: z.number().min(CLIP_FADE_MIN_SECONDS).max(CLIP_FADE_MAX_SECONDS),
  curve: z.enum(CLIP_FADE_CURVES),
})

export const ClipFadesSchema = z.strictObject({
  in: ClipFadeSchema.optional(),
  out: ClipFadeSchema.optional(),
})

export type ClipFade = z.infer<typeof ClipFadeSchema>
export type ClipFades = z.infer<typeof ClipFadesSchema>

export const DEFAULT_CLIP_FADE: Readonly<ClipFade> = {
  enabled: false,
  durationSeconds: 1,
  curve: 'linear',
}

export function hasEnabledClipFade(fades: ClipFades | undefined): boolean {
  return Boolean(fades?.in?.enabled || fades?.out?.enabled)
}
