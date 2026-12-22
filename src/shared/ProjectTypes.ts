import { z } from 'zod'
import { NormalizeEffectSchema } from './TrackEffects'
import { ClipFadesSchema } from './ClipFades'
import { MixLinkSchema, SourceOverrideSchema } from './MixLinkTypes'
import { CrossfadeSettingsSchema } from './audio/CrossfadeTypes'
import { SpeakerIdentityCatalogSchema } from './SpeakerIdentityTypes'
import {
  AudioSourceFingerprintSchema,
  AudioSourceIdSchema,
  ProjectRelativePathSchema,
  SHA256_PATTERN,
} from './source.types'
import { AnalysisRevisionIdSchema, SpeakerIdSchema } from './speech.types'

export {
  AudioSourceFingerprintSchema,
  AudioSourceIdSchema,
  ProjectRelativePathSchema,
} from './source.types'
export type { AudioSourceFingerprint, AudioSourceId, ProjectRelativePath } from './source.types'

export const AudioMetadataSchema = z
  .object({
    durationSeconds: z.number().nonnegative(),
    sampleRate: z.number().int().positive(),
    channels: z.number().int().positive(),
    codec: z.string().min(1),
    bitrateKbps: z.number().nonnegative(),
  })
  .strict()
export type AudioMetadata = z.infer<typeof AudioMetadataSchema>

const AudioSourceLocationSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('copy'), path: ProjectRelativePathSchema }).strict(),
  z
    .object({
      mode: z.literal('reference'),
      path: z
        .string()
        .refine(
          (value) =>
            value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\'),
          'Expected an absolute external path',
        ),
    })
    .strict(),
])

export const AudioSourceSchema = z
  .object({
    id: AudioSourceIdSchema,
    displayName: z.string().min(1),
    location: AudioSourceLocationSchema,
    fingerprint: AudioSourceFingerprintSchema,
    metadata: AudioMetadataSchema,
  })
  .strict()
export type AudioSource = z.infer<typeof AudioSourceSchema>

const WordSchema = z
  .object({
    id: z.string(),
    text: z.string(),
    start: z.number(),
    end: z.number(),
    confidence: z.number().optional(),
    speaker: z.string().optional(),
    muted: z.boolean().default(false),
    audioSourceId: AudioSourceIdSchema.optional(),
    trackId: z.string().optional(),
  })
  .strict()
export type Word = z.infer<typeof WordSchema>

export const TranscriptSchema = z
  .object({
    engine: z.string(),
    model: z.string().optional(),
    words: z.array(WordSchema),
    speakers: z.record(z.string(), z.object({ label: z.string() })).default({}),
  })
  .strict()
export type Transcript = z.infer<typeof TranscriptSchema>

const AdjustmentSchema = z.discriminatedUnion('type', [
  z.object({
    id: z.string(),
    type: z.literal('gain'),
    start: z.number(),
    end: z.number(),
    valueDb: z.number(),
  }),
  z.object({
    id: z.string(),
    type: z.literal('crossfade'),
    at: z.number(),
    durationMs: z.number().default(30),
  }),
])

const MarkerSchema = z.object({
  id: z.string(),
  time: z.number(),
  type: z.enum(['jump_cut', 'note', 'todo']),
  label: z.string().optional(),
  severity: z.enum(['low', 'medium', 'high']).optional(),
  resolved: z.boolean().default(false),
})

export const DEFAULT_BOOKMARK_COLOR = '#a88bd8'
export const BookmarkDetailsSchema = z
  .object({
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    label: z.string().optional(),
    description: z.string().optional(),
  })
  .strict()
export type BookmarkDetails = z.infer<typeof BookmarkDetailsSchema>

const BookmarkSchema = BookmarkDetailsSchema.extend({ id: z.string().min(1) })
const TimelineBookmarkSchema = BookmarkSchema.extend({ time: z.number().nonnegative() })
const ClipBookmarkSchema = BookmarkSchema.extend({ sourceTime: z.number().nonnegative() })
export type TimelineBookmark = z.infer<typeof TimelineBookmarkSchema>
export type ClipBookmark = z.infer<typeof ClipBookmarkSchema>

const ExportSettingsSchema = z.object({
  targetLUFS: z.number().default(-16),
  truePeakDbTP: z.number().default(-1.5),
  format: z.enum(['mp3', 'wav', 'flac', 'aac']).default('mp3'),
  sampleRate: z.number().default(48_000),
})

const LegacyEffectSchema = z.object({
  id: z.string(),
  type: z.enum(['gain', 'eq', 'compressor', 'noise-reduction']),
  enabled: z.boolean().default(true),
  params: z.record(z.string(), z.number()).default({}),
})

const EffectSchema = z.union([NormalizeEffectSchema, LegacyEffectSchema])

export const pauseOrigin = 'long-pause'
export const reviewState = { active: 'active', inactive: 'inactive', approved: 'approved' } as const
export const ClipRedactionSchema = z
  .object({
    id: z.string().min(1),
    sourceStart: z.number().finite().nonnegative(),
    sourceEnd: z.number().finite().nonnegative(),
    crossfade: CrossfadeSettingsSchema.optional(),
    automatic: z
      .object({
        origin: z.literal(pauseOrigin),
        eventId: z.string().min(1),
        state: z.enum([reviewState.active, reviewState.inactive, reviewState.approved]),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((range) => range.sourceEnd > range.sourceStart, 'Redaction must have positive duration')
export type ClipRedaction = z.infer<typeof ClipRedactionSchema>

export const DelaySchema = z
  .object({
    id: z.string().min(1),
    sourceFrame: z.number().int().nonnegative(),
    frames: z.number().int().positive(),
    trackIds: z.array(z.string().min(1)).nonempty().optional(),
  })
  .strict()
export type Delay = z.infer<typeof DelaySchema>

export const ClipSchema = z.object({
  id: z.string(),
  trackId: z.string(),
  audioSourceId: AudioSourceIdSchema,
  sourceStart: z.number().nonnegative(),
  sourceEnd: z.number().nonnegative(),
  outputStart: z.number().nonnegative(),
  gain: z.number().default(1),
  muted: z.boolean().default(false),
  redactions: z.array(ClipRedactionSchema).optional(),
  delays: z.array(DelaySchema).optional(),
  bookmarks: z.array(ClipBookmarkSchema).optional(),
  fades: ClipFadesSchema.optional(),
  locked: z.boolean().optional(),
  group: z
    .object({ id: z.string().min(1), name: z.string().trim().min(1).optional() })
    .strict()
    .optional(),
  sourceOverrides: z.array(SourceOverrideSchema).optional(),
  effects: z.array(LegacyEffectSchema).default([]),
})
export type Clip = z.infer<typeof ClipSchema>

export const TrackSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    clips: z.array(ClipSchema).default([]),
    mixLink: MixLinkSchema.extend({
      hiddenSegments: z
        .array(
          z
            .object({
              masterClipId: z.string().min(1),
              masterSourceStart: z.number().finite().nonnegative(),
              clip: ClipSchema.refine(
                (clip) =>
                  Number.isFinite(clip.sourceStart) &&
                  Number.isFinite(clip.sourceEnd) &&
                  clip.sourceEnd > clip.sourceStart &&
                  !clip.sourceOverrides?.length,
                'Hidden source segment must have valid raw source bounds',
              ),
            })
            .strict(),
        )
        .optional(),
    }).optional(),
    volume: z.number().default(1),
    gainDb: z.number().finite().min(-24).max(24).optional(),
    muted: z.boolean().default(false),
    solo: z.boolean().default(false),
    color: z.string().default('#4f46e5'),
    effects: z.array(EffectSchema).default([]),
  })
  .refine(
    (track) => track.effects.filter((effect) => effect.type === 'normalize').length <= 1,
    'Only one Normalize effect is allowed per track',
  )
export type Track = z.infer<typeof TrackSchema>
/** Content and presentation consumers do not depend on the live mixer level. */
export type TrackContent = Omit<Track, 'volume'>

export const SpeechArtifactRefSchema = z
  .object({
    audioSourceId: AudioSourceIdSchema,
    analysisRevisionId: AnalysisRevisionIdSchema,
    sourceFingerprint: AudioSourceFingerprintSchema,
    artifactPath: ProjectRelativePathSchema,
    artifactSha256: z.string().regex(SHA256_PATTERN),
    artifactByteLength: z.number().int().positive(),
    artifactSchemaVersion: z.number().int().positive(),
    summary: z
      .object({
        transcriptUnitCount: z.number().int().nonnegative(),
        acousticEditUnitCount: z.number().int().nonnegative(),
        speakerCount: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict()
export type SpeechArtifactRef = z.infer<typeof SpeechArtifactRefSchema>

export const SpeakerLabelOverrideSchema = z
  .object({
    audioSourceId: AudioSourceIdSchema,
    analysisRevisionId: AnalysisRevisionIdSchema,
    speechArtifactSha256: z.string().regex(SHA256_PATTERN),
    speakerId: SpeakerIdSchema,
    displayName: z.string().trim().min(1),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional(),
  })
  .strict()
export type SpeakerLabelOverride = z.infer<typeof SpeakerLabelOverrideSchema>

export const ProjectFileSchema = z
  .object({
    version: z.union([
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
      z.literal(6),
      z.literal(7),
      z.literal(8),
      z.literal(9),
    ]),
    createdAt: z.string(),
    audioSettings: z.object({ processingSampleRate: z.literal(48_000) }).strict(),
    audioSources: z.array(AudioSourceSchema),
    speechArtifacts: z.array(SpeechArtifactRefSchema).default([]),
    speakerLabelOverrides: z.array(SpeakerLabelOverrideSchema).default([]),
    speakerIdentities: SpeakerIdentityCatalogSchema.optional(),
    adjustments: z.array(AdjustmentSchema).default([]),
    markers: z.array(MarkerSchema).default([]),
    timelineBookmarks: z.array(TimelineBookmarkSchema).default([]),
    export: ExportSettingsSchema.prefault({}),
    pluginData: z.record(z.string(), z.unknown()).default({}),
    tracks: z.array(TrackSchema).default([]),
  })
  .strict()
  .superRefine((project, context) => {
    const groupNames = new Map<string, string | undefined>()
    const projectTrackIds = new Set(project.tracks.map((track) => track.id))
    const linkedTrackIds = new Set(
      project.tracks.flatMap((track) => track.mixLink?.stemTrackIds ?? []),
    )
    const validateProtection = (clip: Clip, path: (string | number)[], linked: boolean) => {
      const ids = new Set<string>()
      clip.delays?.forEach((delay, index) => {
        if (
          project.version < 8 ||
          ids.has(delay.id) ||
          delay.sourceFrame < (clip.delays?.[index - 1]?.sourceFrame ?? 0) ||
          delay.sourceFrame >
            Math.round(
              (project.audioSources.find((s) => s.id === clip.audioSourceId)?.metadata
                .durationSeconds ?? 0) * 48000,
            ) ||
          (delay.trackIds &&
            (!delay.trackIds.includes(clip.trackId) ||
              delay.trackIds.some((id) => !projectTrackIds.has(id)) ||
              new Set(delay.trackIds).size !== delay.trackIds.length))
        )
          context.addIssue({
            code: 'custom',
            path: [...path, 'delays', index],
            message: 'Invalid delay identity, version or position',
          })
        ids.add(delay.id)
      })
      if (clip.locked === undefined && !clip.group) return
      if (project.version < 7 || linked) {
        context.addIssue({
          code: 'custom',
          path,
          message: linked
            ? 'Linked backup clips cannot be grouped or locked'
            : 'Clip groups and locks require project version 7',
        })
      }
      if (!clip.group) return
      const { id, name } = clip.group
      if (groupNames.has(id) && groupNames.get(id) !== name)
        context.addIssue({ code: 'custom', path, message: 'Group members must share a name' })
      groupNames.set(id, name)
    }
    if (
      project.version < 6 &&
      project.tracks.some(
        (track) =>
          track.clips.some((clip) => clip.fades) ||
          track.mixLink?.hiddenSegments?.some(({ clip }) => clip.fades),
      )
    ) {
      context.addIssue({
        code: 'custom',
        path: ['version'],
        message: 'Clip fades require project version 6',
      })
    }
    const bookmarkIds = new Set<string>()
    const validateBookmark = (id: string, path: (number | string)[]) => {
      if (project.version < 5 || bookmarkIds.has(id)) {
        context.addIssue({
          code: 'custom',
          path,
          message:
            project.version < 5 ? 'Bookmarks require project version 5' : 'Duplicate bookmark ID',
        })
      }
      bookmarkIds.add(id)
    }
    project.timelineBookmarks.forEach((bookmark, index) =>
      validateBookmark(bookmark.id, ['timelineBookmarks', index]),
    )
    project.tracks.forEach((track, trackIndex) => {
      track.clips.forEach((clip, clipIndex) => {
        validateProtection(
          clip,
          ['tracks', trackIndex, 'clips', clipIndex],
          linkedTrackIds.has(track.id),
        )
        clip.bookmarks?.forEach((bookmark, index) => {
          const path = ['tracks', trackIndex, 'clips', clipIndex, 'bookmarks', index]
          validateBookmark(bookmark.id, path)
          if (bookmark.sourceTime < clip.sourceStart || bookmark.sourceTime >= clip.sourceEnd) {
            context.addIssue({ code: 'custom', path, message: 'Bookmark is outside its clip' })
          }
        })
      })
      track.mixLink?.hiddenSegments?.forEach(({ clip }, index) => {
        validateProtection(clip, ['tracks', trackIndex, 'mixLink', 'hiddenSegments', index], true)
        if (clip.bookmarks?.length) {
          context.addIssue({
            code: 'custom',
            path: ['tracks', trackIndex, 'mixLink', 'hiddenSegments', index],
            message: 'Hidden clip segments cannot carry bookmarks',
          })
        }
      })
    })
    if (
      project.version < 4 &&
      project.tracks.some(
        (track) =>
          track.gainDb !== undefined || track.effects.some((effect) => effect.type === 'normalize'),
      )
    ) {
      context.addIssue({
        code: 'custom',
        path: ['version'],
        message: 'Track gain and Normalize require project version 4',
      })
    }
    if (
      project.version === 2 &&
      project.tracks.some(
        (track) => track.mixLink || track.clips.some((clip) => clip.sourceOverrides),
      )
    ) {
      context.addIssue({
        code: 'custom',
        path: ['version'],
        message: 'Source relationships require project version 3',
      })
    }
    const trackIds = new Set<string>(),
      clipIds = new Set<string>(),
      owners = new Set<string>()
    for (const track of project.tracks) {
      if (trackIds.has(track.id))
        context.addIssue({ code: 'custom', path: ['tracks'], message: 'Duplicate track ID' })
      trackIds.add(track.id)
      for (const segment of track.mixLink?.hiddenSegments ?? []) {
        const parent = track.clips.find((clip) => clip.id === segment.masterClipId)
        const source = project.audioSources.find(
          (source) => source.id === segment.clip.audioSourceId,
        )
        const end = segment.masterSourceStart + segment.clip.sourceEnd - segment.clip.sourceStart
        if (
          !parent ||
          !track.mixLink!.stemTrackIds.includes(segment.clip.trackId) ||
          !source ||
          segment.clip.sourceEnd > source.metadata.durationSeconds ||
          (parent.sourceStart < end && parent.sourceEnd > segment.masterSourceStart)
        )
          context.addIssue({
            code: 'custom',
            path: ['tracks'],
            message:
              'Hidden source segments require a current parent, linked child and valid hidden source coverage',
          })
      }
      for (const stemId of track.mixLink?.stemTrackIds ?? []) {
        const stem = project.tracks.find((candidate) => candidate.id === stemId)
        if (!stem || stemId === track.id || stem.mixLink || owners.has(stemId))
          context.addIssue({
            code: 'custom',
            path: ['tracks'],
            message:
              'Mix sources require existing, uniquely owned children without nesting or cycles',
          })
        owners.add(stemId)
      }
      for (const clip of track.clips) {
        if (clipIds.has(clip.id))
          context.addIssue({ code: 'custom', path: ['tracks'], message: 'Duplicate clip ID' })
        clipIds.add(clip.id)
        const ids = new Set<string>()
        const ranges = [...(clip.sourceOverrides ?? [])].sort(
          (a, b) => a.sourceStart - b.sourceStart,
        )
        ranges.forEach((range, index) => {
          if (
            ids.has(range.id) ||
            (index > 0 && ranges[index - 1].sourceEnd > range.sourceStart) ||
            range.stemTrackIds.some((id) => !track.mixLink?.stemTrackIds.includes(id))
          )
            context.addIssue({
              code: 'custom',
              path: ['tracks'],
              message:
                'Source overrides require unique IDs, nonoverlapping ranges and linked children',
            })
          ids.add(range.id)
        })
      }
    }
    const sources = new Map(project.audioSources.map((source) => [source.id, source]))
    if (sources.size !== project.audioSources.length) {
      context.addIssue({
        code: 'custom',
        path: ['audioSources'],
        message: 'Duplicate AudioSourceId',
      })
    }
    project.audioSources.forEach((source, sourceIndex) => {
      if (
        source.location.mode === 'copy' &&
        !source.location.path.startsWith(`media/${source.id}/`)
      ) {
        context.addIssue({
          code: 'custom',
          path: ['audioSources', sourceIndex, 'location', 'path'],
          message: 'Copied media must use its source-specific media directory',
        })
      }
    })
    project.tracks.forEach((track, trackIndex) => {
      track.clips.forEach((clip, clipIndex) => {
        const path = ['tracks', trackIndex, 'clips', clipIndex]
        const source = sources.get(clip.audioSourceId)
        if (!source) {
          context.addIssue({
            code: 'custom',
            path: [...path, 'audioSourceId'],
            message: 'Clip references unknown AudioSource',
          })
        } else if (
          clip.sourceEnd <= clip.sourceStart ||
          clip.sourceEnd > source.metadata.durationSeconds
        ) {
          context.addIssue({
            code: 'custom',
            path,
            message: 'Clip source range is outside AudioSource duration',
          })
        }
        if (clip.trackId !== track.id) {
          context.addIssue({
            code: 'custom',
            path: [...path, 'trackId'],
            message: 'Clip trackId does not match its track',
          })
        }
        clip.sourceOverrides?.forEach((override, index) => {
          if (source && override.sourceEnd > source.metadata.durationSeconds) {
            context.addIssue({
              code: 'custom',
              path: [...path, 'sourceOverrides', index],
              message: 'Source override bounds must remain within the audio source',
            })
          }
        })
        const redactionIds = new Set<string>()
        clip.redactions?.forEach((redaction, index) => {
          if (redaction.automatic && project.version < 9)
            context.addIssue({
              code: 'custom',
              path: [...path, 'redactions', index],
              message: 'Automatic edits require project version 9',
            })
          if (
            redactionIds.has(redaction.id) ||
            (source && redaction.sourceEnd > source.metadata.durationSeconds)
          ) {
            context.addIssue({
              code: 'custom',
              path: [...path, 'redactions', index],
              message:
                'Redactions require unique clip-local IDs and bounds within the audio source',
            })
          }
          redactionIds.add(redaction.id)
        })
      })
    })
    const speechArtifactKeys = new Set<string>()
    project.speechArtifacts.forEach((reference, referenceIndex) => {
      const source = sources.get(reference.audioSourceId)
      const key = `${reference.audioSourceId}:${reference.analysisRevisionId}`
      if (speechArtifactKeys.has(key)) {
        context.addIssue({
          code: 'custom',
          path: ['speechArtifacts', referenceIndex],
          message: 'Only one speech artifact may exist for a source and analysis revision',
        })
      }
      speechArtifactKeys.add(key)
      if (!source) {
        context.addIssue({
          code: 'custom',
          path: ['speechArtifacts', referenceIndex, 'audioSourceId'],
          message: 'Speech artifact references unknown AudioSource',
        })
        return
      }
      if (JSON.stringify(reference.sourceFingerprint) !== JSON.stringify(source.fingerprint)) {
        context.addIssue({
          code: 'custom',
          path: ['speechArtifacts', referenceIndex, 'sourceFingerprint'],
          message: 'Speech artifact fingerprint does not match AudioSource',
        })
      }
      const expectedPath = `speech/${reference.audioSourceId}/revision-${reference.analysisRevisionId}.json`
      const contentAddressedPath = `speech/${reference.audioSourceId}/revision-${reference.analysisRevisionId}-${reference.artifactSha256}.json`
      if (
        reference.artifactPath !== expectedPath &&
        reference.artifactPath !== contentAddressedPath
      ) {
        context.addIssue({
          code: 'custom',
          path: ['speechArtifacts', referenceIndex, 'artifactPath'],
          message: 'Speech artifact path must identify its source and analysis revision',
        })
      }
    })
    const overrides = new Set<string>()
    project.speakerLabelOverrides.forEach((override, overrideIndex) => {
      const reference = project.speechArtifacts.find(
        (candidate) =>
          candidate.audioSourceId === override.audioSourceId &&
          candidate.analysisRevisionId === override.analysisRevisionId &&
          candidate.artifactSha256 === override.speechArtifactSha256,
      )
      if (!reference) {
        context.addIssue({
          code: 'custom',
          path: ['speakerLabelOverrides', overrideIndex],
          message: 'Speaker label override is not bound to the current speech artifact',
        })
      }
      const key = `${override.audioSourceId}:${override.analysisRevisionId}:${override.speakerId}`
      if (overrides.has(key)) {
        context.addIssue({
          code: 'custom',
          path: ['speakerLabelOverrides', overrideIndex],
          message: 'Duplicate speaker label override',
        })
      }
      overrides.add(key)
    })
  })
  .transform((project) => ({ ...project, version: 9 as const }))
export type ProjectFile = z.infer<typeof ProjectFileSchema>

export function createEmptyProject(createdAt = new Date().toISOString()): ProjectFile {
  return ProjectFileSchema.parse({
    version: 9,
    createdAt,
    audioSettings: { processingSampleRate: 48_000 },
    audioSources: [],
    speechArtifacts: [],
    speakerLabelOverrides: [],
    tracks: [],
  })
}
