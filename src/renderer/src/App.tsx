import { needsProjectSave } from '@shared/ProjectSaveState'
import { startRecoveryTimer } from './RecoveryTimer'
import type { ProjectCommand } from '@shared/ProjectCommands'
import { useConfirmation } from './components/ui/UseConfirmation'
import { ProjectMenu } from './components/project/ProjectMenu'
import { hasSpeakerRerunImpact } from '@shared/SpeakerRerunImpact'
import { useTrackContent } from './hooks/UseTrackContent'
import { AudioPreparationProgress } from './components/audio-preparation/AudioPreparationProgress'
import { usePreparationProgressStore } from './stores/PreparationProgressStore'
import { MissingMediaDialog } from './components/project/MissingMediaDialog'
import { useMediaRecoveryStore } from './stores/MediaRecoveryStore'
import type { SpeechTaskSelection } from '@shared/SpeechTaskPlanner'
import { saveSpeakerIdentities } from './actions/SpeakerIdentityActions'
import { useSpeechBatchStore } from './stores/speechBatch.store'
import type { PublicMessage } from '@shared/publicMessages'
import { TaskFailure } from './components/ui/TaskFeedback'
import { normalizePublicError } from './i18n/messages'
import { useTranslation } from './i18n/useTranslation'
import { SettingsDialog } from './components/settings/SettingsDialog'
import { OnboardingDialog } from './components/onboarding/OnboardingDialog'
import { useLocaleStore } from './stores/locale.store'
import { LocaleNotice } from './components/LocaleNotice'
import { ProjectUpdate } from './components/project/ProjectUpdate'
import { attachRedactionPreview } from './actions/PlaybackActions'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { AudioSourceId } from '@shared/ProjectTypes'
import type { AudioDropDelta, ImportMode } from '@shared/import.types'
import { canPlaceAudioDrop } from '@shared/AudioDropPlacement'
import type {
  OpenProjectRequest,
  OpenProjectResult,
  ProjectDraft,
  RendererSession,
  SessionPrecondition,
  WorkspaceToken,
} from '@shared/session.types'
import type { SpeechAnalysisJobId } from '@shared/ipc.types'
import { setAudioPlayerInstance, type IAudioPlayer } from '@shared/PlayerTypes'
import { WorkletAudioPlayer } from './audio/WorkletAudioPlayer'
import { PlaybackTimelineAdapter } from './audio/PlaybackTimelineAdapter'
import { ContinuousPcmSampleProvider } from './audio/samples/ContinuousPcmSampleProvider'
import { BinaryWaveformDataProvider } from './components/Waveform/BinaryWaveformDataProvider'
import type { WaveformDataProvider } from './components/Waveform/WaveformDataProvider'
import { WaveformView } from './components/Waveform/WaveformView'
import type { WaveformAudioDrop } from './components/Waveform/UseAudioDrop'
import { FileInfoPanel } from './components/FileInfoPanel'
import { EditorWorkspace } from './components/Workspace/EditorWorkspace'
import { TransportBar } from './components/Transport/TransportBar'
import { TranscriptPanel } from './components/Transcript/TranscriptPanel'
import { ExportModal } from './components/Export/ExportModal'
import { Icon } from './components/ui/Icon'
import { Button } from './components/ui/Button'
import { useEditorStore } from './stores/editor.store'
import { usePlaybackStore } from './stores/PlaybackStore'
import {
  applyCommittedAudioDrop,
  releaseAudioDropCommit,
  reserveAudioDropCommit,
  useTimelineStore,
} from './stores/TimelineStore'
import { useTranscriptStore } from './stores/transcript.store'
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'
import { createSessionLoadCoordinator, type SessionLoadCoordinator } from './sessionLoadCoordinator'
import { reconcileImportedSession } from './importSessionReconciler'

interface ImportState {
  id: string
  workspaceToken: WorkspaceToken
  revision: number
}

interface TranscriptJobIdentity extends SessionPrecondition {
  jobId: SpeechAnalysisJobId
}

interface PreparedRendererSession {
  player: IAudioPlayer
  subscriptions: (() => void)[]
  waveforms: ReadonlyMap<AudioSourceId, WaveformDataProvider>
}

interface RendererSessionLoad {
  session: RendererSession
  retainVisibleEditorState?: boolean
  importLedger?: {
    submittedDraft: ProjectDraft
    submittedLocalEditRevision: number
  }
}

interface OpenOperationLedger {
  startingSession: RendererSession
  visibleDraft: ProjectDraft
  wasDirty: boolean
  localEditRevision: number
}

type OpenOperationDescriptor =
  | { kind: 'manual' }
  | { kind: 'pending'; requestId: string }
  | {
      kind: 'starter'
      onboarding?: boolean
      starterKind: 'sample' | 'empty'
      onOutcome: (switched: boolean) => void
    }

interface QueuedOpenOperation {
  descriptor: OpenOperationDescriptor
  resolve: () => void
  reject: (reason: unknown) => void
}

function hasModal() {
  return !!document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')
}
function snapshotDraft(): ProjectDraft | null {
  const current = useEditorStore.getState().session
  if (!current) return null
  return {
    tracks: useTimelineStore.getState().tracks,
    timelineBookmarks: useTimelineStore.getState().timelineBookmarks,
    export: current.draft.export,
  }
}

export default function App() {
  const { t } = useTranslation()
  const [waveforms, setWaveforms] = useState<ReadonlyMap<AudioSourceId, WaveformDataProvider>>(
    new Map(),
  )
  const [importState, setImportState] = useState<ImportState | null>(null)
  const [importError, setImportError] = useState<PublicMessage | null>(null)
  const [saveError, setSaveError] = useState<PublicMessage | null>(null)
  const [playbackError, setPlaybackError] = useState<PublicMessage | null>(null)
  const [error, setError] = useState<PublicMessage | null>(null)
  const [reportIds, setReportIds] = useState<string[] | null>(null)
  const [exportTrigger, setExportTrigger] = useState<HTMLButtonElement | null>(null)
  const [showResources, setShowResources] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [settingsNavigationId, setSettingsNavigationId] = useState(0)
  const showOnboarding = useLocaleStore(
    (state) => state.hydrated && state.onboardingDisposition === 'pending',
  )
  const playerRef = useRef<IAudioPlayer | null>(null)
  const playerSubscriptions = useRef<(() => void)[]>([])
  const initialized = useRef(false)
  const transcriptJob = useRef<TranscriptJobIdentity | null>(null)
  const observedBackgroundTracks = useRef<{
    workspaceToken: WorkspaceToken
    ids: Set<string>
  } | null>(null)
  const cancelledTranscriptJob = useRef<TranscriptJobIdentity | null>(null)
  const importJob = useRef<(SessionPrecondition & { jobId: string }) | null>(null)
  const loadCoordinator = useRef<SessionLoadCoordinator<RendererSessionLoad> | null>(null)
  const lastSwitchTransition = useRef<string | null>(null)
  const suspendedSession = useRef<SessionPrecondition | null>(null)
  const openQueue = useRef<QueuedOpenOperation[]>([])
  const processingOpenQueue = useRef(false)
  const manualOpenPromise = useRef<Promise<void> | null>(null)
  const activeOpenRequests = useRef(0)

  const session = useEditorStore((state) => state.session)
  useEffect(
    () =>
      startRecoveryTimer(
        () => (suspendedSession.current || processingOpenQueue.current ? null : snapshotDraft()),
        (request) => window.electronAPI.project.snapshot(request),
        (reason) => setError(normalizePublicError(reason)),
      ),
    [],
  )
  const isDirty = useEditorStore((state) => state.isDirty)
  const loadEditorSession = useEditorStore((state) => state.loadSession)
  const acknowledgeSave = useEditorStore((state) => state.acknowledgeSave)
  const tracks = useTrackContent()
  const isGenerating = useSpeechBatchStore((state) => state.isGenerating)
  const generatingStatus = useSpeechBatchStore((state) => state.generatingStatus)

  const destroyPlayer = useCallback(async (): Promise<void> => {
    const player = playerRef.current
    playerRef.current = null
    setAudioPlayerInstance(null)
    usePlaybackStore.getState().setPreparing(false)
    playerSubscriptions.current.splice(0).forEach((unsubscribe) => unsubscribe())
    if (!player) return
    player.pause()
    await player.destroy()
  }, [])

  if (!loadCoordinator.current) {
    loadCoordinator.current = createSessionLoadCoordinator(
      async ({ session: result }: RendererSessionLoad): Promise<PreparedRendererSession> => {
        const player = new PlaybackTimelineAdapter(new WorkletAudioPlayer())
        try {
          const waveformProviders = new Map<AudioSourceId, WaveformDataProvider>()
          for (const source of result.sources) {
            await player.registerAudioSource(
              source.id,
              new ContinuousPcmSampleProvider({
                ...source.cache,
                workspaceToken: result.workspaceToken,
              }),
            )
            waveformProviders.set(source.id, new BinaryWaveformDataProvider(source.cache))
          }
          player.setTracks(result.draft.tracks)
          return {
            player,
            waveforms: waveformProviders,
            subscriptions: [
              player.onTimeUpdate((time) =>
                usePlaybackStore.getState().setCurrentTime(time, player.getOutputCurrentTime()),
              ),
              player.onPlayStateChange((playing) => {
                usePlaybackStore.getState().setPlaying(playing)
                if (playing && playerRef.current === player) setPlaybackError(null)
              }),
              player.onPreparationStateChange(usePlaybackStore.getState().setPreparing),
              player.onDurationChange((duration) => {
                usePlaybackStore.getState().setDuration(duration, player.getOutputDuration())
                usePlaybackStore
                  .getState()
                  .setCurrentTime(player.getCurrentTime(), player.getOutputCurrentTime())
              }),
              player.onEnded(() => usePlaybackStore.getState().setPlaying(false)),
              player.onError((reason) => {
                if (playerRef.current === player) setPlaybackError(normalizePublicError(reason))
              }),
              attachRedactionPreview(player),
            ],
          }
        } catch (error) {
          await player.destroy()
          throw error
        }
      },
      async (request, prepared, isCurrent) => {
        let result = request.session
        let preserveDirty = false
        const latestDraft = request.importLedger ? snapshotDraft() : null
        if (request.importLedger && latestDraft) {
          const reconciled = reconcileImportedSession(
            result,
            request.importLedger.submittedDraft,
            latestDraft,
            request.importLedger.submittedLocalEditRevision,
            useEditorStore.getState().localEditRevision,
          )
          result = reconciled.session
          preserveDirty = reconciled.preserveDirty
          prepared.player.setTracks(result.draft.tracks)
        }
        await destroyPlayer()
        if (!isCurrent()) return
        usePlaybackStore.getState().reset()
        if (request.retainVisibleEditorState) {
          useTimelineStore.getState().refreshAudioSources(result.sources)
          prepared.player.setTracks(useTimelineStore.getState().tracks)
        } else {
          useTimelineStore
            .getState()
            .loadFromProject(result.sources, result.draft.tracks, result.draft.timelineBookmarks)
          useTranscriptStore.getState().reset()
        }
        useTranscriptStore.getState().loadAnalyses(result.speechAnalyses)
        playerSubscriptions.current = prepared.subscriptions
        usePlaybackStore
          .getState()
          .setDuration(prepared.player.getDuration(), prepared.player.getOutputDuration?.())
        playerRef.current = prepared.player
        setAudioPlayerInstance(prepared.player)
        loadEditorSession(result, request.retainVisibleEditorState || preserveDirty)
        setWaveforms(prepared.waveforms)
        setPlaybackError(null)
        if (!request.retainVisibleEditorState && !request.importLedger) {
          setError(null)
          setSaveError(null)
          setImportError(null)
        }
      },
      async (prepared) => {
        prepared.subscriptions.forEach((unsubscribe) => unsubscribe())
        await prepared.player.destroy()
      },
    )
  }

  const invalidateTranscriptJob = useCallback(() => {
    transcriptJob.current = null
    useSpeechBatchStore.getState().reset()
  }, [])

  const invalidateImportJob = useCallback(() => {
    if (importJob.current) usePreparationProgressStore.getState().end(importJob.current.jobId)
    importJob.current = null
    setImportState(null)
  }, [])

  const invalidateImportJobForSession = useCallback(
    (appliedSession: SessionPrecondition | null) => {
      if (importJob.current && !sessionMatchesTranscriptJob(appliedSession, importJob.current))
        invalidateImportJob()
    },
    [invalidateImportJob],
  )

  const invalidateTranscriptJobForSession = useCallback(
    (appliedSession: SessionPrecondition | null) => {
      if (
        transcriptJob.current &&
        !sessionMatchesTranscriptJob(appliedSession, transcriptJob.current)
      )
        invalidateTranscriptJob()
    },
    [invalidateTranscriptJob],
  )

  const loadSession = useCallback(
    (
      result: RendererSession,
      importLedger?: RendererSessionLoad['importLedger'],
      retainVisibleEditorState = false,
    ) => {
      if (useEditorStore.getState().session?.workspaceToken !== result.workspaceToken)
        useSpeechBatchStore.getState().reset()
      invalidateTranscriptJobForSession(result)
      invalidateImportJobForSession(result)
      return loadCoordinator.current!.load({
        session: result,
        retainVisibleEditorState,
        importLedger,
      })
    },
    [invalidateImportJobForSession, invalidateTranscriptJobForSession],
  )

  useEffect(
    () => window.electronAPI.on.mediaRecoveryChanged(useMediaRecoveryStore.getState().receive),
    [],
  )

  useEffect(() => {
    if (initialized.current) return
    initialized.current = true
    void window.electronAPI.project
      .initialize()
      .then(loadSession)
      .catch((reason: unknown) => {
        setError(normalizePublicError(reason))
      })
    return () => {
      const invalidation = loadCoordinator.current?.invalidate() ?? Promise.resolve()
      void Promise.allSettled([invalidation, destroyPlayer()])
    }
  }, [destroyPlayer, loadSession])

  useEffect(
    () =>
      window.electronAPI.on.importProgress((progress) => {
        const editorSession = useEditorStore.getState().session
        if (
          importJobMatches(importJob.current, progress) &&
          sessionMatchesTranscriptJob(editorSession, progress)
        )
          usePreparationProgressStore.getState().receiveImport(progress)
      }),
    [],
  )

  useEffect(
    () =>
      window.electronAPI.on.projectOpenProgress((event) => {
        usePreparationProgressStore.getState().receiveOpen(event)
      }),
    [],
  )

  const applyBackgroundSession = useCallback(
    async (
      incoming: RendererSession,
      submittedDraft: ProjectDraft,
      importedDrop?: { jobId: string; delta: AudioDropDelta },
    ) => {
      const player = playerRef.current
      const before = useEditorStore.getState().session
      if (!before || before.workspaceToken !== incoming.workspaceToken) return
      let registrationError: PublicMessage | undefined
      for (const source of incoming.sources) {
        if (!before.sources.some((existing) => existing.id === source.id)) {
          try {
            await player?.registerAudioSource(
              source.id,
              new ContinuousPcmSampleProvider({
                ...source.cache,
                workspaceToken: incoming.workspaceToken,
              }),
            )
          } catch (error) {
            if (!importedDrop) throw error
            // The project commit already won; a playback failure cannot discard its editor delta.
            registrationError ??= normalizePublicError(error)
          }
        }
      }
      const latest = useEditorStore.getState().session
      if (
        !latest ||
        latest.workspaceToken !== incoming.workspaceToken ||
        player !== playerRef.current
      )
        return
      if (incoming.revision < latest.revision && !importedDrop) return
      const visible = snapshotDraft()!
      if (observedBackgroundTracks.current?.workspaceToken !== incoming.workspaceToken)
        observedBackgroundTracks.current = {
          workspaceToken: incoming.workspaceToken,
          ids: new Set(),
        }
      const submittedIds = observedBackgroundTracks.current.ids
      for (const track of [...submittedDraft.tracks, ...latest.draft.tracks])
        submittedIds.add(track.id)
      const visibleIds = new Set(visible.tracks.map((track) => track.id))
      const additions = incoming.draft.tracks.filter(
        (track) =>
          !submittedIds.has(track.id) &&
          !visibleIds.has(track.id) &&
          !(importedDrop?.delta.kind === 'new-track' && importedDrop.delta.track.id === track.id),
      )
      for (const track of incoming.draft.tracks) submittedIds.add(track.id)
      if (importedDrop && !applyCommittedAudioDrop(importedDrop.jobId, importedDrop.delta))
        throw new Error('Committed drop no longer matches the editor')
      useTimelineStore.getState().appendImportedTracks(additions)
      const mergedTracks = useTimelineStore.getState().tracks
      const published = {
        ...(incoming.revision < latest.revision ? latest : incoming),
        draft: { ...visible, tracks: mergedTracks },
      }
      useTimelineStore.getState().refreshAudioSources(published.sources)
      useTranscriptStore.getState().loadAnalyses(published.speechAnalyses)
      loadEditorSession(published, true)
      player?.setTracks(mergedTracks)
      setWaveforms((previous) => {
        const next = new Map(previous)
        for (const source of published.sources)
          if (!next.has(source.id))
            next.set(source.id, new BinaryWaveformDataProvider(source.cache))
        return next
      })
      if (registrationError) setImportError(registrationError)
    },
    [loadEditorSession],
  )

  const speechDraft = useRef<ProjectDraft | null>(null)
  useEffect(
    () =>
      window.electronAPI.on.speechAnalysisProgress((progress) => {
        const current = useEditorStore.getState().session
        if (
          !transcriptJobMatches(transcriptJob.current, progress) ||
          !sessionMatchesTranscriptJob(current, progress)
        )
          return
        useSpeechBatchStore.getState().update(
          {
            stage: progress.stage,
            percent: progress.percent,
            stageStartedAtMs: progress.stageStartedAtMs,
            estimatedDurationMs: progress.estimatedDurationMs,
          },
          progress.batch,
        )
        if (progress.session && speechDraft.current)
          void applyBackgroundSession(progress.session, speechDraft.current).catch(
            (reason: unknown) => {
              if (
                transcriptJobMatches(transcriptJob.current, progress) &&
                sessionMatchesTranscriptJob(useEditorStore.getState().session, progress)
              )
                useSpeechBatchStore.getState().fail(normalizePublicError(reason))
            },
          )
      }),
    [applyBackgroundSession],
  )

  const applyOpenResult = useCallback(
    async (result: OpenProjectResult, ledger: OpenOperationLedger) => {
      const current = useEditorStore.getState().session
      const requiresResume = sameSession(suspendedSession.current, result.session)
      if (
        current?.workspaceToken === result.session.workspaceToken &&
        current.revision === result.session.revision &&
        !requiresResume
      ) {
        setError(openResultMessage(result))
        return
      }
      let sessionToLoad = result.session
      let retainVisibleEditorState = false
      if (result.outcome === 'stayed') {
        const saveAdvancedRollback = !sameSession(ledger.startingSession, result.session)
        const latestState = useEditorStore.getState()
        const visibleStillBelongsToStartingSession = sameSession(
          latestState.session,
          ledger.startingSession,
        )
        const latestDraft = visibleStillBelongsToStartingSession
          ? (snapshotDraft() ?? ledger.visibleDraft)
          : ledger.visibleDraft
        const hasLaterEdits =
          visibleStillBelongsToStartingSession &&
          latestState.localEditRevision > ledger.localEditRevision
        if (!saveAdvancedRollback || hasLaterEdits) {
          sessionToLoad = { ...result.session, draft: latestDraft }
          retainVisibleEditorState = true
        }
      }
      await loadSession(sessionToLoad, undefined, retainVisibleEditorState)
      suspendedSession.current = null
      setError(openResultMessage(result))
    },
    [loadSession],
  )

  const captureOpenOperation = useCallback((): {
    request: OpenProjectRequest
    ledger: OpenOperationLedger
  } | null => {
    const current = useEditorStore.getState().session
    if (!current) return null
    const visibleDraft = snapshotDraft()
    if (!visibleDraft) return null
    const editor = useEditorStore.getState()
    const operationId = crypto.randomUUID()
    const ledger = {
      startingSession: current,
      visibleDraft,
      wasDirty: editor.isDirty,
      localEditRevision: editor.localEditRevision,
    }
    if (!needsProjectSave(current, editor.isDirty))
      return {
        ledger,
        request: {
          operationId,
          workspaceToken: current.workspaceToken,
          revision: current.revision,
          isDirty: false,
        },
      }
    return {
      ledger,
      request: {
        operationId,
        workspaceToken: current.workspaceToken,
        revision: current.revision,
        isDirty: true,
        draft: visibleDraft,
      },
    }
  }, [])

  useEffect(
    () =>
      window.electronAPI.on.projectWillSwitch(async (event) => {
        const current = useEditorStore.getState().session
        const matchesVisibleSession =
          current?.workspaceToken === event.workspaceToken && current.revision === event.revision
        if (
          !current ||
          (!matchesVisibleSession && activeOpenRequests.current === 0) ||
          lastSwitchTransition.current === event.transitionId
        )
          return
        lastSwitchTransition.current = event.transitionId
        suspendedSession.current = event
        invalidateTranscriptJob()
        invalidateImportJob()
        importJob.current = null
        setImportState(null)
        setExportTrigger(null)
        try {
          await (loadCoordinator.current?.invalidate() ?? Promise.resolve())
          await destroyPlayer()
          usePlaybackStore.getState().reset()
          await window.electronAPI.project.acknowledgeSwitch(event)
        } catch (reason) {
          setError(normalizePublicError(reason))
        }
      }),
    [destroyPlayer, invalidateImportJob, invalidateTranscriptJob],
  )

  const drainOpenQueue = useCallback(async () => {
    if (processingOpenQueue.current) return
    processingOpenQueue.current = true
    try {
      while (openQueue.current.length > 0) {
        const captured = captureOpenOperation()
        if (!captured) return
        const operation = openQueue.current.shift()!
        activeOpenRequests.current += 1
        usePreparationProgressStore.getState().beginOpen(captured.request.operationId)
        try {
          const result =
            operation.descriptor.kind === 'manual'
              ? await window.electronAPI.project.openDialog(captured.request)
              : operation.descriptor.kind === 'starter'
                ? await window.electronAPI.project.openStarter(
                    captured.request,
                    operation.descriptor.starterKind,
                  )
                : await window.electronAPI.project.openPending({
                    ...captured.request,
                    requestId: operation.descriptor.requestId,
                  })
          if (
            result.outcome === 'switched' ||
            sameSession(suspendedSession.current, result.session)
          )
            usePreparationProgressStore.getState().prepareEditor(captured.request.operationId)
          await applyOpenResult(result, captured.ledger)
          if (operation.descriptor.kind === 'starter')
            operation.descriptor.onOutcome(result.outcome === 'switched')
          operation.resolve()
        } catch (reason) {
          if (operation.descriptor.kind !== 'starter' || !operation.descriptor.onboarding)
            setError(normalizePublicError(reason))
          operation.reject(reason)
        } finally {
          usePreparationProgressStore.getState().end(captured.request.operationId)
          activeOpenRequests.current -= 1
          if (operation.descriptor.kind === 'manual') manualOpenPromise.current = null
        }
      }
    } finally {
      processingOpenQueue.current = false
    }
  }, [applyOpenResult, captureOpenOperation])

  const enqueueOpen = useCallback(
    (descriptor: OpenOperationDescriptor): Promise<void> => {
      if (descriptor.kind === 'manual' && manualOpenPromise.current)
        return manualOpenPromise.current
      const queued = new Promise<void>((resolve, reject) => {
        openQueue.current.push({ descriptor, resolve, reject })
      })
      if (descriptor.kind === 'manual') manualOpenPromise.current = queued
      void drainOpenQueue()
      return queued
    },
    [drainOpenQueue],
  )

  useEffect(
    () =>
      window.electronAPI.on.pendingProjectOpen(async ({ requestId }) => {
        try {
          await enqueueOpen({ kind: 'pending', requestId })
        } catch {
          // The queue already exposed the sanitized failure and must continue with later items.
        }
      }),
    [enqueueOpen],
  )

  useEffect(() => {
    if (session) void drainOpenQueue()
  }, [drainOpenQueue, session])

  useEffect(() => {
    playerRef.current?.setTracks(useTimelineStore.getState().tracks)
    return useTimelineStore.subscribe((state, previous) => {
      if (state.tracks !== previous.tracks) playerRef.current?.setTracks(state.tracks)
    })
  }, [])

  const snapshot = useCallback(snapshotDraft, [])

  const save = useCallback(
    async (saveAs = false) => {
      const current = snapshot()
      const currentSession = useEditorStore.getState().session
      if (!current || !currentSession) return
      const capturedLocalEditRevision = useEditorStore.getState().localEditRevision
      try {
        const saved = await (saveAs
          ? window.electronAPI.project.saveAs({
              workspaceToken: currentSession.workspaceToken,
              revision: currentSession.revision,
              draft: current,
            })
          : window.electronAPI.project.save({
              workspaceToken: currentSession.workspaceToken,
              revision: currentSession.revision,
              draft: current,
            }))
        if (!saved) return
        if (!sameSession(useEditorStore.getState().session, currentSession)) return
        acknowledgeSave(saved, capturedLocalEditRevision)
        if (saved.workspaceToken !== currentSession.workspaceToken) {
          const position = playerRef.current?.getCurrentTime() ?? 0
          await loadSession(saved, undefined, true)
          if (useEditorStore.getState().session?.workspaceToken !== saved.workspaceToken) return
          playerRef.current?.seekTo(position)
        }
        invalidateTranscriptJobForSession(useEditorStore.getState().session)
        invalidateImportJobForSession(useEditorStore.getState().session)
        setSaveError(null)
      } catch (reason) {
        if (sameSession(useEditorStore.getState().session, currentSession))
          setSaveError(normalizePublicError(reason))
      }
    },
    [
      acknowledgeSave,
      invalidateImportJobForSession,
      invalidateTranscriptJobForSession,
      loadSession,
      snapshot,
    ],
  )

  const newProject = useCallback(async (): Promise<boolean> => {
    let switched = false
    await enqueueOpen({
      kind: 'starter',
      starterKind: 'empty',
      onOutcome: (value) => {
        switched = value
      },
    })
    return switched
  }, [enqueueOpen])

  const [modalOpen, setModalOpen] = useState(false)
  useEffect(() => {
    const sync = () => setModalOpen(hasModal())
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open', 'aria-modal', 'role'],
    })
    return () => observer.disconnect()
  }, [])
  const menuReady = !!session && !importState && !modalOpen
  useEffect(() => {
    window.electronAPI.project.setMenuReady?.(menuReady)
  }, [menuReady])
  const runProjectCommand = useCallback(
    (command: ProjectCommand) => {
      if (!useEditorStore.getState().session || importState || hasModal()) return
      const operation =
        command === 'save'
          ? save(false)
          : command === 'save-as'
            ? save(true)
            : command === 'open'
              ? enqueueOpen({ kind: 'manual' })
              : newProject()
      void operation.catch((reason: unknown) => setError(normalizePublicError(reason)))
    },
    [enqueueOpen, importState, newProject, save],
  )

  useEffect(() => window.electronAPI.on.projectCommand?.(runProjectCommand), [runProjectCommand])
  useEffect(
    () =>
      window.electronAPI.on.openRecentDiagnostic(() => {
        setReportIds([])
        setSettingsNavigationId((value) => value + 1)
        setShowSettings(true)
      }),
    [],
  )
  useEffect(
    () =>
      window.electronAPI.on.projectCloseRequest?.(({ requestId }) => {
        void (async () => {
          let allowed = false
          try {
            const current = useEditorStore.getState()
            // A clean session needs no project transition; onboarding and settings may be open.
            // Unsaved work still uses the guarded transition and must not interrupt a modal.
            if (!importJob.current) {
              if (!current.session || !needsProjectSave(current.session, current.isDirty))
                allowed = true
              else if (!document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'))
                allowed = await newProject()
            }
          } catch (reason) {
            setError(normalizePublicError(reason))
          }
          await window.electronAPI.project.respondToClose(requestId, allowed)
        })()
      }),
    [newProject],
  )

  useKeyboardShortcuts({
    onSave: importState ? undefined : () => void save(false),
  })

  useEffect(() => {
    const api = window.electronAPI.audioDrop
    return api?.onCommitRequest(({ jobId, placement, duration }) => {
      const current = useEditorStore.getState().session
      const draft = snapshotDraft()
      const job = importJob.current
      const ready =
        current &&
        draft &&
        job?.jobId === jobId &&
        job.workspaceToken === current.workspaceToken &&
        !suspendedSession.current &&
        canPlaceAudioDrop(draft.tracks, placement, duration) &&
        reserveAudioDropCommit(jobId)
      api.replyToCommit(
        jobId,
        ready
          ? { jobId, draft, workspaceToken: current.workspaceToken, revision: current.revision }
          : null,
      )
    })
  }, [])

  const importAudio = useCallback(
    async (mode: ImportMode, drop?: WaveformAudioDrop) => {
      const selectionSession = useEditorStore.getState().session
      if (!selectionSession || importJob.current || importState) return false
      const selection = drop
        ? { token: drop.id, displayName: drop.displayName }
        : await window.electronAPI.audio.selectImportFile(selectionSession)
      if (!selection || importJob.current) return false
      const submittedDraft = snapshot()
      const submittedSession = useEditorStore.getState().session
      if (
        !submittedDraft ||
        !submittedSession ||
        submittedSession.workspaceToken !== selectionSession.workspaceToken
      )
        return false
      const id = crypto.randomUUID()
      setImportState({
        id,
        workspaceToken: submittedSession.workspaceToken,
        revision: submittedSession.revision,
      })
      importJob.current = {
        jobId: id,
        workspaceToken: submittedSession.workspaceToken,
        revision: submittedSession.revision,
      }
      usePreparationProgressStore.getState().beginImport(importJob.current, selection.displayName)
      setImportError(null)
      try {
        const imported = await window.electronAPI.audio.startImport({
          workspaceToken: submittedSession.workspaceToken,
          revision: submittedSession.revision,
          jobId: id,
          selectionToken: selection.token,
          mode,
          draft: submittedDraft,
          ...(drop ? { dropPlacement: drop.placement } : {}),
        })
        const latestSession = useEditorStore.getState().session
        const identity = {
          jobId: id,
          workspaceToken: submittedSession.workspaceToken,
          revision: submittedSession.revision,
        }
        if (
          importJobMatches(importJob.current, identity) &&
          importJobMatches(imported, identity) &&
          latestSession?.workspaceToken === imported.workspaceToken
        ) {
          usePreparationProgressStore.getState().prepareEditor(id)
          await applyBackgroundSession(
            imported.value,
            submittedDraft,
            imported.drop ? { jobId: id, delta: imported.drop } : undefined,
          )
          return true
        }
      } catch (reason) {
        const identity = {
          jobId: id,
          workspaceToken: submittedSession.workspaceToken,
          revision: submittedSession.revision,
        }
        if (
          (!drop || normalizePublicError(reason).reason !== 'cancelled') &&
          importJobMatches(importJob.current, identity) &&
          sessionMatchesTranscriptJob(useEditorStore.getState().session, identity)
        )
          setImportError(normalizePublicError(reason))
      } finally {
        releaseAudioDropCommit(id)
        const identity = {
          jobId: id,
          workspaceToken: submittedSession.workspaceToken,
          revision: submittedSession.revision,
        }
        if (
          importJobMatches(importJob.current, identity) &&
          sessionMatchesTranscriptJob(useEditorStore.getState().session, identity)
        )
          invalidateImportJob()
      }
      return false
    },
    [importState, invalidateImportJob, applyBackgroundSession, snapshot],
  )

  const cancelImport = useCallback(async () => {
    if (!importState) return
    const progress = usePreparationProgressStore.getState()
    if (progress.importing?.id !== importState.id || !progress.importing.canCancel) return
    progress.cancelling(importState.id)
    try {
      await window.electronAPI.audio.cancelImport({
        workspaceToken: importState.workspaceToken,
        revision: importState.revision,
        jobId: importState.id,
      })
    } catch (reason) {
      usePreparationProgressStore.getState().cancelFailed(importState.id)
      throw reason
    }
  }, [importState])

  const { confirmAction, confirmation } = useConfirmation()
  const generateTranscript = useCallback(
    async (
      trackId?: string,
      tasks: SpeechTaskSelection = { text: 'missing', speakers: 'missing' },
    ) => {
      const selectedTracks = useTimelineStore
        .getState()
        .tracks.filter((track) => trackId === undefined || track.id === trackId)
      const sourceIds = new Set(
        selectedTracks.flatMap((track) => track.clips.map((clip) => clip.audioSourceId)),
      )
      const currentSession = useEditorStore.getState().session
      if (!sourceIds.size || !currentSession || transcriptJob.current) return
      const jobId = crypto.randomUUID() as SpeechAnalysisJobId
      const job = {
        jobId,
        workspaceToken: currentSession.workspaceToken,
        revision: currentSession.revision,
      }
      transcriptJob.current = job
      try {
        const draft = snapshotDraft()
        if (!draft) return
        const resetsLabels =
          (tasks.text === 'replace' || tasks.speakers === 'replace') &&
          (hasSpeakerRerunImpact(currentSession.speakerIdentities, sourceIds) ||
            useTranscriptStore
              .getState()
              .analyses.some(
                (analysis) =>
                  sourceIds.has(analysis.audioSourceId) &&
                  analysis.speakerLabelOverrides.length > 0,
              ))
        const confirmSpeakerLabelReset =
          resetsLabels &&
          (await confirmAction(
            tasks.text === 'skip' ? 'speakers' : tasks.speakers === 'skip' ? 'text' : 'both',
          ))
        if (
          resetsLabels &&
          (!confirmSpeakerLabelReset ||
            !transcriptJobMatches(transcriptJob.current, job) ||
            !sessionMatchesTranscriptJob(useEditorStore.getState().session, job) ||
            draft.tracks !== useTimelineStore.getState().tracks)
        )
          return
        speechDraft.current = draft
        useSpeechBatchStore.getState().begin(tasks.text === 'skip' ? 'speakers' : 'text')
        const unavailable = await window.electronAPI.speechAnalysis.checkAvailability(tasks)
        if (
          transcriptJobMatches(cancelledTranscriptJob.current, job) ||
          !transcriptJobMatches(transcriptJob.current, job) ||
          !sessionMatchesTranscriptJob(useEditorStore.getState().session, job)
        )
          return
        if (unavailable) throw unavailable
        const generated = await window.electronAPI.speechAnalysis.start({
          workspaceToken: currentSession.workspaceToken,
          revision: currentSession.revision,
          jobId,
          scope: trackId === undefined ? { kind: 'all' } : { kind: 'track', trackId },
          tasks,
          language: 'auto',
          draft,
          ...(confirmSpeakerLabelReset ? { confirmSpeakerLabelReset: true } : {}),
        })
        const latest = useEditorStore.getState().session
        if (
          !transcriptJobMatches(transcriptJob.current, generated) ||
          !transcriptJobMatches(job, generated) ||
          !sessionMatchesTranscriptJob(latest, job)
        )
          return
        await applyBackgroundSession(generated.value, draft)
        if (
          !transcriptJobMatches(transcriptJob.current, job) ||
          !sessionMatchesTranscriptJob(useEditorStore.getState().session, job)
        )
          return
        useSpeechBatchStore.getState().finish(generated.batch)
      } catch (reason) {
        if (
          transcriptJobMatches(transcriptJob.current, job) &&
          sessionMatchesTranscriptJob(useEditorStore.getState().session, job)
        )
          if (transcriptJobMatches(cancelledTranscriptJob.current, job))
            useSpeechBatchStore.getState().finishCancelled()
          else useSpeechBatchStore.getState().fail(normalizePublicError(reason))
      } finally {
        if (transcriptJobMatches(transcriptJob.current, job)) {
          transcriptJob.current = null
          if (useSpeechBatchStore.getState().isGenerating) useSpeechBatchStore.getState().finish()
        }
      }
    },
    [applyBackgroundSession, confirmAction],
  )

  const cancelSpeechAnalysis = useCallback(() => {
    const job = transcriptJob.current
    if (!job) return
    cancelledTranscriptJob.current = job
    void window.electronAPI.speechAnalysis.cancel(job).catch((reason: unknown) => {
      if (
        transcriptJobMatches(transcriptJob.current, job) &&
        sessionMatchesTranscriptJob(useEditorStore.getState().session, job)
      )
        useSpeechBatchStore.getState().fail(normalizePublicError(reason))
    })
  }, [])

  const primarySource = session?.sources[0]
  const projectDuration = tracks
    .flatMap((track) => track.clips)
    .reduce(
      (maximum, clip) => Math.max(maximum, clip.outputStart + clip.sourceEnd - clip.sourceStart),
      0,
    )
  const openDiagnostics = (ids: string[]) => {
    setReportIds(ids)
    setSettingsNavigationId((value) => value + 1)
    setShowSettings(true)
  }
  const exportDraft = exportTrigger ? snapshot() : null

  return (
    <div
      data-redencut-session-ready={Boolean(session)}
      data-redencut-dirty={isDirty}
      data-redencut-busy={Boolean(importState) || isGenerating}
      style={{
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--color-bg-primary)',
      }}
    >
      <header className="project-header">
        <div className="project-identity">
          <ProjectMenu
            name={
              session?.workspace.kind === 'saved'
                ? session.workspace.displayName
                : t('app.untitled')
            }
            disabled={!menuReady}
            onCommand={runProjectCommand}
          />
          <span className="project-save-state">
            <i data-dirty={isDirty || session?.workspace.kind !== 'saved'} />
            {session?.workspace.kind === 'temporary'
              ? t('app.notSavedProject')
              : isDirty
                ? t('app.unsaved')
                : t('app.saved')}
          </span>
        </div>
        <div className="project-actions">
          <ProjectUpdate blocked={!menuReady} />

          <Button
            size="sm"
            variant="primary"
            onClick={(event) => setExportTrigger(event.currentTarget)}
            disabled={!tracks.length}
          >
            <Icon name="upload" /> {t('export.title')}
          </Button>
        </div>
      </header>

      {!showSettings && !showOnboarding && <LocaleNotice />}
      {error && (
        <TaskFailure
          message={error}
          onDismiss={() => setError(null)}
          onDiagnostics={openDiagnostics}
        >
          <Button size="sm" onClick={() => runProjectCommand('open')}>
            {t('app.openProject')}
          </Button>
        </TaskFailure>
      )}
      {saveError && (
        <TaskFailure
          message={saveError}
          onDismiss={() => setSaveError(null)}
          onDiagnostics={openDiagnostics}
        >
          <Button size="sm" onClick={() => void save(true)}>
            {t('app.saveAs')}
          </Button>
        </TaskFailure>
      )}
      {importError && (
        <TaskFailure
          message={importError}
          onDismiss={() => setImportError(null)}
          onDiagnostics={openDiagnostics}
        >
          <Button
            size="sm"
            disabled={!!importState}
            onClick={() =>
              void importAudio('copy').catch((reason) =>
                setImportError(normalizePublicError(reason)),
              )
            }
          >
            {t('dialogs.importAudio')}
          </Button>
        </TaskFailure>
      )}
      <AudioPreparationProgress
        onCancel={() =>
          void cancelImport().catch((reason: unknown) => setError(normalizePublicError(reason)))
        }
      />

      <EditorWorkspace
        audio={(workspaceControls) => (
          <WaveformView
            workspaceControls={workspaceControls}
            audioDetails={
              primarySource ? (
                <FileInfoPanel
                  displayName={primarySource.displayName}
                  metadata={primarySource.metadata}
                />
              ) : null
            }
            duration={projectDuration}
            providersBySource={waveforms}
            onAddTrack={() =>
              void importAudio('copy').catch((reason: unknown) =>
                setError(normalizePublicError(reason)),
              )
            }
            onAudioDrop={(drop) => importAudio('copy', drop)}
            isImporting={Boolean(importState)}
          />
        )}
        transcript={(workspaceControls) => (
          <TranscriptPanel
            onSaveSpeakerIdentities={(expected, next) =>
              saveSpeakerIdentities(expected, next, async (updated) => {
                const draft = snapshotDraft()
                if (draft) await applyBackgroundSession(updated, draft)
              })
            }
            workspaceControls={workspaceControls}
            onGenerate={(trackId) => void generateTranscript(trackId)}
            onRun={(scope, tasks) =>
              void generateTranscript(scope.kind === 'track' ? scope.trackId : undefined, tasks)
            }
            isGenerating={isGenerating}
            generatingStatus={generatingStatus}
            onCancel={cancelSpeechAnalysis}
            onOpenSettings={() => {
              setShowResources(true)
              setSettingsNavigationId((value) => value + 1)
              setShowSettings(true)
            }}
            onOpenDiagnostics={openDiagnostics}
          />
        )}
        transport={(workspaceControls) => (
          <TransportBar
            workspaceControls={workspaceControls}
            onOpenSettings={() => setShowSettings(true)}
          />
        )}
      />
      {playbackError && (
        <div className="playback-failure">
          <TaskFailure
            message={playbackError}
            onDismiss={() => setPlaybackError(null)}
            onDiagnostics={openDiagnostics}
          />
        </div>
      )}
      {confirmation}
      <MissingMediaDialog />
      {showSettings && (
        <SettingsDialog
          navigationId={settingsNavigationId}
          initialTab={reportIds ? 'diagnostics' : showResources ? 'resources' : 'general'}
          diagnosticsRequest={
            reportIds?.length ? { kind: 'failure', diagnosticIds: reportIds } : { kind: 'recent' }
          }
          autoCollect={Boolean(reportIds?.length)}
          onClose={() => {
            setShowResources(false)
            setShowSettings(false)
            setReportIds(null)
          }}
        />
      )}
      {session && showOnboarding && (
        <OnboardingDialog
          onStart={async (starterKind) => {
            let switched = false
            await enqueueOpen({
              kind: 'starter',
              starterKind,
              onboarding: true,
              onOutcome: (value) => {
                switched = value
              },
            })
            return switched
          }}
        />
      )}
      {exportTrigger && exportDraft && session ? (
        <ExportModal
          session={session}
          draft={exportDraft}
          trigger={exportTrigger}
          onClose={() => setExportTrigger(null)}
        />
      ) : null}
    </div>
  )
}

function transcriptJobMatches(
  active: TranscriptJobIdentity | null,
  candidate: TranscriptJobIdentity,
): boolean {
  return (
    active?.jobId === candidate.jobId &&
    active.workspaceToken === candidate.workspaceToken &&
    active.revision === candidate.revision
  )
}

function sessionMatchesTranscriptJob(
  session: SessionPrecondition | null,
  job: SessionPrecondition,
): boolean {
  return session?.workspaceToken === job.workspaceToken
}

function importJobMatches(
  active: (SessionPrecondition & { jobId: string }) | null,
  candidate: SessionPrecondition & { jobId: string },
): boolean {
  return (
    active?.jobId === candidate.jobId &&
    active.workspaceToken === candidate.workspaceToken &&
    active.revision === candidate.revision
  )
}

function openResultMessage(result: OpenProjectResult): PublicMessage | null {
  if (result.outcome === 'switched' || result.reason === 'cancelled') return null
  return { reason: result.reason }
}

function sameSession(left: SessionPrecondition | null, right: SessionPrecondition): boolean {
  return left?.workspaceToken === right.workspaceToken && left.revision === right.revision
}
