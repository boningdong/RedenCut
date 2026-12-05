import { z } from 'zod'
import type { AudioDropCommitRequest, AudioDropDelta } from './import.types'
import type { ProjectDraft, SessionPrecondition } from './session.types'

export const AudioDropChannels = {
  Gesture: 'audio-drop:gesture',
  Regions: 'audio-drop:regions',
  CommitRequest: 'audio-drop:commit-request',
  CommitReply: 'audio-drop:commit-reply',
} as const

export const AudioDropPointSchema = z.object({ x: z.number().finite(), y: z.number().finite() })
export type AudioDropPoint = z.infer<typeof AudioDropPointSchema>

export const AudioDropRegionsSchema = z.object({
  id: z.string().uuid(),
  regions: z
    .array(
      z.object({
        left: z.number().finite(),
        right: z.number().finite(),
        includeRight: z.boolean(),
        top: z.number().finite(),
        bottom: z.number().finite(),
      }),
    )
    .max(4096),
})
export type AudioDropRegions = z.infer<typeof AudioDropRegionsSchema>

export type AudioDropGesture =
  | {
      kind: 'hover' | 'release'
      id: string
      point: AudioDropPoint
      duration: number
      displayName: string
    }
  | { kind: 'clear'; id: string }

export interface AudioDropCommitAdmission extends AudioDropCommitRequest {
  jobId: string
}

export interface AudioDropCommitReply extends SessionPrecondition {
  jobId: string
  draft: ProjectDraft
}

export interface AudioDropAPI {
  onGesture(listener: (gesture: AudioDropGesture) => void): () => void
  publishRegions(regions: AudioDropRegions): void
  onCommitRequest(listener: (request: AudioDropCommitAdmission) => void): () => void
  replyToCommit(jobId: string, reply: AudioDropCommitReply | null): void
}

export type { AudioDropDelta }
