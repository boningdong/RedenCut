import type { AudioSource, AudioSourceId, Clip, ProjectFile, Track } from './ProjectTypes'
import type { AudioDropPlacement } from './AudioDropPlacement'

export type ImportMode = 'copy' | 'reference'
export type ImportJobState = 'preparing' | 'committing' | 'committed' | 'cancelled' | 'failed'
export type ImportCancellationResult = 'cancelled' | 'commit-won' | 'not-found'
type ImportStage =
  'selected' | 'validating' | 'copying' | 'referencing' | 'building-cache' | 'publishing' | 'ready'

export interface ImportSelection {
  token: string
  displayName: string
}

export type AudioDropDelta =
  { kind: 'new-track'; track: Track } | { kind: 'existing-track'; clip: Clip }

export interface AudioDropCommitRequest {
  id: string
  placement: AudioDropPlacement
  duration: number
}

export interface ImportProgress {
  importId: string
  displayName: string
  stage: ImportStage
  percent: number
}

export interface WaveformLevelDescriptor {
  samplesPerBucket: 256 | 4096 | 65536
  bucketCount: number
}

export interface AudioSourceCacheDescriptor {
  audioSourceId: AudioSourceId
  sampleRate: number
  channels: number
  frameCount: number
  waveformLevels: WaveformLevelDescriptor[]
}

export interface ImportResult<CommitValue = void> {
  project: ProjectFile
  source: AudioSource
  cache: AudioSourceCacheDescriptor
  value: CommitValue
  drop?: AudioDropDelta
}

export interface WorkspaceDescriptor {
  kind: 'temporary' | 'saved'
  displayName: string
  portable: boolean
}
