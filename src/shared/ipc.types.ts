import type { DiagnosticCollectionRequest } from './DiagnosticBundleTypes'
import type { AudioDropAPI, AudioDropDelta } from './AudioDropTypes'
import type { AudioDropPlacement } from './AudioDropPlacement'
import type { ProjectCommand, ProjectCloseRequest } from './ProjectCommands'
import type { DiagnosticReportPreview, DiagnosticSaveResult } from './diagnostics.types'
import type { PreparedAudioAPI } from './PreparedAudioTypes'
import type { ProjectOpenProgressEvent } from './AudioPreparationTypes'
import type {
  MediaRecoverySnapshot,
  MediaRecoveryRequest,
  LocateMediaRequest,
} from './MediaRecoveryTypes'
import type { SpeechTaskSelection } from './SpeechTaskPlanner'
import type { SaveSpeakerIdentitiesRequest } from './SpeakerIdentityTypes'
import type { SpeechBatchScope, SpeechBatchProgress, SpeechBatchSummary } from './speechBatch.types'
import type { ResourceSnapshot, ResourcePreparation } from './resources.types'
import type { PublicMessage, TranscriptionProgress, SpeechProgress } from './publicMessages'
import type {
  AppPreferencesSnapshot,
  ThemeId,
  FeaturePreferences,
  OnboardingDisposition,
} from './appPreferences.types'
import type { LocalePreference } from './i18n/locale.types'
import type { WorkspaceLayout, WorkspaceLayoutReadResult } from './workspaceLayout.types'
import type {
  ImportCancellationResult,
  ImportMode,
  ImportProgress,
  ImportSelection,
} from './import.types'
import type { AudioSourceId, Transcript } from './ProjectTypes'
import type { TranscriptionCancellationResult, TranscriptionJobId } from './transcriber.types'
import type {
  OpenProjectRequest,
  OpenProjectResult,
  ProjectDraft,
  ProjectMutationRequest,
  RendererSession,
  SessionPrecondition,
} from './session.types'
import type { RenameSpeakerRequest } from './speakerLabel.types'
import type { DroppedThemeFile, ThemePaneBounds } from './themes/ThemeTypes'

export interface ProjectSwitchEvent extends SessionPrecondition {
  transitionId: string
}

export interface PendingProjectOpenEvent {
  requestId: string
  displayName: string
}

export interface IpcError extends PublicMessage {
  code: 'stale-session' | 'cancelled' | 'invalid-request' | 'operation-failed'
  message: string
  reason: PublicMessage['reason']
}

export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: IpcError }

export type ExportJobId = string & { readonly __brand: 'ExportJobId' }
export type SpeechAnalysisJobId = string & { readonly __brand: 'SpeechAnalysisJobId' }
export type ExportCancellationResult = 'cancelled' | 'commit-won' | 'not-found'

interface SessionJobRequest<JobId extends string = string> extends SessionPrecondition {
  jobId: JobId
}

export type CancelSessionJobRequest<JobId extends string = string> = SessionJobRequest<JobId>

export interface ImportJobRequest extends SessionJobRequest {
  selectionToken: string
  mode: ImportMode
  draft: ProjectDraft
  dropPlacement?: AudioDropPlacement
}

export interface TranscriptionJobRequest extends SessionJobRequest<TranscriptionJobId> {
  audioSourceId: AudioSourceId
  language?: string
}

export type SpeechAnalysisJobRequest = SessionJobRequest<SpeechAnalysisJobId> & {
  language: string
  draft: ProjectDraft
  tasks?: SpeechTaskSelection
  mode?: 'missing' | 'regenerate'
  confirmSpeakerLabelReset?: boolean
} & (
    | { audioSourceId: AudioSourceId; scope?: never }
    | { scope: SpeechBatchScope; audioSourceId?: never }
  )

export interface ExportJobRequest extends SessionJobRequest<ExportJobId> {
  draft: ProjectDraft
  format: ProjectDraft['export']['format']
}

export interface SessionJobResult<
  T,
  JobId extends string = string,
> extends SessionJobRequest<JobId> {
  value: T
}

export interface ImportProgressEvent extends SessionJobRequest {
  displayName: string
  stage: ImportProgress['stage']
  percent: number
}

export interface TranscriptProgressEvent extends SessionJobRequest<TranscriptionJobId> {
  status: TranscriptionProgress
}

export interface SpeechAnalysisProgressEvent
  extends SessionJobRequest<SpeechAnalysisJobId>, SpeechProgress {
  batch?: SpeechBatchProgress
  session?: RendererSession
}

export interface RenderProgress {
  percent: number
  currentSeconds: number
  totalSeconds: number
}

export interface RenderProgressEvent extends SessionJobRequest<ExportJobId>, RenderProgress {}

import type { UpdateAction, UpdateSnapshot } from './UpdateTypes'
export interface IElectronAPI {
  updates?: {
    read(): Promise<UpdateSnapshot | null>
    onChange(handler: (snapshot: UpdateSnapshot) => void): () => void
    action(action: UpdateAction, version?: string): Promise<void>
  }
  audioDrop?: AudioDropAPI
  preparedAudio: PreparedAudioAPI
  resourcesSelectWhisper(modelId: string): Promise<ResourceSnapshot>
  resourcesGet(): Promise<ResourceSnapshot>
  resourcesPrepare(target: ResourcePreparation): Promise<ResourceSnapshot>
  resourcesOpenGuide(guide: 'tools' | 'python'): Promise<void>
  resourcesCancel(): Promise<ResourceSnapshot>
  onResourcesChanged(listener: (snapshot: ResourceSnapshot) => void): () => void
  appPreferences: {
    get(): Promise<AppPreferencesSnapshot>
    setTheme(themeId: ThemeId): Promise<AppPreferencesSnapshot>
    migrateTheme(themeId: ThemeId): Promise<AppPreferencesSnapshot>
    setFeaturePreferences(input: FeaturePreferences): Promise<AppPreferencesSnapshot>
    setOnboardingDisposition(value: OnboardingDisposition): Promise<AppPreferencesSnapshot>
    setLocale(preference: LocalePreference): Promise<AppPreferencesSnapshot>
    onChanged(listener: (value: AppPreferencesSnapshot) => void): () => void
  }
  themeFiles: {
    refresh(): Promise<AppPreferencesSnapshot>
    openFolder(): Promise<void>
    install(files: DroppedThemeFile[]): Promise<AppPreferencesSnapshot>
    publishPane(bounds: ThemePaneBounds): void
    onNativeHover(listener: (hovering: boolean) => void): () => void
  }
  workspaceLayout: {
    get(): Promise<WorkspaceLayoutReadResult>
    set(layout: WorkspaceLayout): Promise<WorkspaceLayout>
  }
  audio: {
    selectImportFile(expected: SessionPrecondition): Promise<ImportSelection | null>
    startImport(
      request: ImportJobRequest,
    ): Promise<SessionJobResult<RendererSession> & { drop?: AudioDropDelta }>
    cancelImport(request: CancelSessionJobRequest): Promise<ImportCancellationResult>
  }
  mediaRecovery: {
    locate(request: LocateMediaRequest): Promise<void>
    continue(request: MediaRecoveryRequest): Promise<void>
    cancel(request: MediaRecoveryRequest): Promise<void>
  }
  project: {
    setMenuReady?(ready: boolean): void
    respondToClose(requestId: string, allowed: boolean): Promise<boolean>
    initialize(): Promise<RendererSession>
    snapshot(request: ProjectMutationRequest): Promise<void>
    openStarter(request: OpenProjectRequest, kind: 'sample' | 'empty'): Promise<OpenProjectResult>
    openDialog(request: OpenProjectRequest): Promise<OpenProjectResult>
    openPending(request: OpenProjectRequest & { requestId: string }): Promise<OpenProjectResult>
    acknowledgeSwitch(event: ProjectSwitchEvent): Promise<boolean>
    save(request: ProjectMutationRequest): Promise<RendererSession | null>
    saveAs(request: ProjectMutationRequest): Promise<RendererSession | null>
  }
  transcript: {
    checkAvailability(): Promise<PublicMessage | null>
    generate(
      request: TranscriptionJobRequest,
    ): Promise<SessionJobResult<Transcript, TranscriptionJobId>>
    cancel(
      request: CancelSessionJobRequest<TranscriptionJobId>,
    ): Promise<TranscriptionCancellationResult>
  }
  speechAnalysis: {
    checkAvailability(tasks?: SpeechTaskSelection): Promise<PublicMessage | null>
    start(
      request: SpeechAnalysisJobRequest,
    ): Promise<
      SessionJobResult<RendererSession, SpeechAnalysisJobId> & { batch?: SpeechBatchSummary }
    >
    cancel(
      request: CancelSessionJobRequest<SpeechAnalysisJobId>,
    ): Promise<TranscriptionCancellationResult>
  }
  diagnostics: {
    previewReport(request: DiagnosticCollectionRequest): Promise<DiagnosticReportPreview>
    saveReport(previewId: string): Promise<DiagnosticSaveResult>
    showSavedReport(previewId: string): Promise<void>
    inspectReport(previewId: string): Promise<void>
    releaseReport(previewId: string): Promise<void>
  }
  speakerIdentity: {
    save(request: SaveSpeakerIdentitiesRequest): Promise<RendererSession>
  }
  speakerLabel: {
    rename(request: RenameSpeakerRequest): Promise<RendererSession>
  }
  render: {
    startExport(request: ExportJobRequest): Promise<SessionJobResult<boolean, ExportJobId>>
    cancelExport(request: CancelSessionJobRequest<ExportJobId>): Promise<ExportCancellationResult>
  }
  on: {
    openRecentDiagnostic(callback: () => void): () => void
    projectCommand(callback: (command: ProjectCommand) => void): () => void
    projectCloseRequest(callback: (request: ProjectCloseRequest) => void): () => void
    projectOpenProgress(callback: (event: ProjectOpenProgressEvent) => void): () => void
    mediaRecoveryChanged(callback: (snapshot: MediaRecoverySnapshot) => void): () => void

    importProgress(callback: (progress: ImportProgressEvent) => void): () => void
    transcriptProgress(callback: (progress: TranscriptProgressEvent) => void): () => void
    speechAnalysisProgress(callback: (progress: SpeechAnalysisProgressEvent) => void): () => void
    renderProgress(callback: (progress: RenderProgressEvent) => void): () => void
    projectWillSwitch(callback: (event: ProjectSwitchEvent) => void | Promise<void>): () => void
    pendingProjectOpen(
      callback: (event: PendingProjectOpenEvent) => void | Promise<void>,
    ): () => void
  }
}

declare global {
  interface Window {
    electronAPI: IElectronAPI
  }
}
