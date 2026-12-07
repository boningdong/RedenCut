import { z } from 'zod'

export const ThemeBaseSchema = z.enum(['dark', 'light'])
export const ThemeIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
export const ThemeColorRoles = [
  'workspace',
  'panel',
  'raised',
  'main-text',
  'secondary-text',
  'border',
  'accent',
  'waveform',
  'playhead',
  'redaction',
] as const
export type ThemeColorRole = (typeof ThemeColorRoles)[number]
export type ThemeBase = z.infer<typeof ThemeBaseSchema>
export type ThemeColors = Partial<Record<ThemeColorRole, string>>

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/)
export const ThemeFileSchema = z.strictObject({
  version: z.literal(1),
  id: ThemeIdSchema,
  name: z.string().min(1).max(80).regex(/\S/),
  base: ThemeBaseSchema,
  colors: z.strictObject(
    Object.fromEntries(ThemeColorRoles.map((role) => [role, hex.optional()])) as Record<
      ThemeColorRole,
      z.ZodOptional<typeof hex>
    >,
  ),
  trackColors: z.array(hex).length(8).optional(),
})

export const ThemeFileSuffix = '.theme.json'
export const ThemeFileMaxBytes = 32 * 1024
export const ThemeDropMaxFiles = 32

export interface ThemeDescriptor {
  id: string
  name: string
  base: ThemeBase
  colors: ThemeColors
  trackColors?: readonly string[]
  source: 'built-in' | 'custom'
}

type ThemeIssueReason =
  | 'filename'
  | 'unreadable'
  | 'size'
  | 'json'
  | 'version'
  | 'format'
  | 'role'
  | 'hex'
  | 'trackColors'
  | 'duplicate'
  | 'destination'
  | 'write'

export interface ThemeIssue {
  filename: string
  reason: ThemeIssueReason
  detail?: string
}

export interface ThemeContrastWarning {
  filename: string
  foreground: ThemeColorRole | 'track'
  trackSlot?: number
  background: ThemeColorRole
  ratio: number
}

export interface ThemeCatalogSnapshot {
  custom: ThemeDescriptor[]
  issues: ThemeIssue[]
  warnings: ThemeContrastWarning[]
  scanFailed: boolean
  install?: { issues: ThemeIssue[]; count: number; warnings: ThemeContrastWarning[] }
  fallback?: { id: string; base: ThemeBase; reason: 'missing' | 'invalid'; saveFailed: boolean }
}

export interface ThemeFileResult {
  id: number
  kind: 'startup' | 'refresh' | 'install'
  issues: ThemeIssue[]
  warnings: ThemeContrastWarning[]
  scanFailed: boolean
  installed?: number
  skipped?: number
  fallback?: ThemeCatalogSnapshot['fallback']
}

export const ThemeChannels = {
  Refresh: 'themes:refresh',
  OpenFolder: 'themes:open-folder',
  Install: 'themes:install',
  Pane: 'themes:drop-pane',
  Hover: 'themes:drop-hover',
} as const

export interface DroppedThemeFile {
  name: string
  bytes?: Uint8Array
  failure?: 'size' | 'unreadable'
}

const fileName = z.string().min(1).max(255)
export const DroppedThemeFilesSchema = z
  .array(
    z.union([
      z.strictObject({
        name: fileName,
        bytes: z.instanceof(Uint8Array).refine((bytes) => bytes.byteLength <= ThemeFileMaxBytes),
      }),
      z.strictObject({ name: fileName, failure: z.enum(['size', 'unreadable']) }),
    ]),
  )
  .max(ThemeDropMaxFiles)

export const ThemePaneBoundsSchema = z
  .strictObject({
    left: z.number(),
    top: z.number(),
    right: z.number(),
    bottom: z.number(),
  })
  .nullable()
export type ThemePaneBounds = z.infer<typeof ThemePaneBoundsSchema>
