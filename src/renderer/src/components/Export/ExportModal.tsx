import type { PublicMessage } from '@shared/publicMessages'
import { Button } from '../ui/Button'
import { TaskFailure, meterAttributes } from '../ui/TaskFeedback'
import { Icon } from '../ui/Icon'
import { normalizePublicError } from '../../i18n/messages'
// ─────────────────────────────────────────────────────────────────────────────
// ExportModal
//
// Triggered from the "Export" button in the transport bar area.
// Shows a format selector, track-processing summary, and export progress. Destination
// selection remains main-process owned.
// ─────────────────────────────────────────────────────────────────────────────

import React, { useState, useCallback, useEffect, useRef } from 'react'
import type { ExportJobId, RenderProgress } from '@shared/ipc.types'
import type { ProjectDraft, RendererSession, SessionPrecondition } from '@shared/session.types'

import { useTranslation } from '../../i18n/useTranslation'

interface ExportModalProps {
  session: RendererSession
  draft: ProjectDraft
  trigger?: HTMLButtonElement
  onClose: () => void
}

type ExportState =
  | { status: 'idle' }
  | { status: 'exporting'; progress: RenderProgress }
  | { status: 'done' }
  | { status: 'error'; message: PublicMessage }

interface ActiveExportIdentity extends SessionPrecondition {
  jobId: ExportJobId
}

export function ExportModal({ session, draft, trigger, onClose }: ExportModalProps) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    if (!element.open) element.showModal()
    return () => element.close()
  }, [])
  const [format, setFormat] = useState<ProjectDraft['export']['format']>('mp3')
  const [exportState, setExportState] = useState<ExportState>({ status: 'idle' })
  const [isCancelling, setIsCancelling] = useState(false)
  const activeJob = useRef<ActiveExportIdentity | null>(null)
  const cancellationOwner = useRef<ActiveExportIdentity | null>(null)
  const currentSession = useRef<SessionPrecondition>({
    workspaceToken: session.workspaceToken,
    revision: session.revision,
  })
  currentSession.current = {
    workspaceToken: session.workspaceToken,
    revision: session.revision,
  }

  useEffect(() => {
    const active = activeJob.current
    if (active && !sameSession(active, currentSession.current)) {
      activeJob.current = null
      cancellationOwner.current = null
      setIsCancelling(false)
      setExportState({ status: 'idle' })
    }
  }, [session.revision, session.workspaceToken])

  // Subscribe to render progress events
  useEffect(() => {
    return window.electronAPI.on.renderProgress((progress) => {
      if (
        !activeJobMatches(activeJob.current, progress) ||
        !sameSession(currentSession.current, progress)
      )
        return
      setExportState({ status: 'exporting', progress })
    })
  }, [])

  const handleExport = useCallback(async () => {
    setExportState({
      status: 'exporting',
      progress: { percent: 0, currentSeconds: 0, totalSeconds: 0 },
    })
    const identity: ActiveExportIdentity = {
      jobId: crypto.randomUUID() as ExportJobId,
      workspaceToken: session.workspaceToken,
      revision: session.revision,
    }
    activeJob.current = identity
    let shouldFinish = false
    try {
      const exported = await window.electronAPI.render.startExport({
        ...identity,
        draft: { ...draft, export: { ...draft.export, format } },
        format,
      })
      if (activeJobMatches(cancellationOwner.current, identity)) return
      if (
        !activeJobMatches(activeJob.current, identity) ||
        !sameSession(currentSession.current, identity) ||
        !activeJobMatches(identity, exported)
      )
        return
      shouldFinish = true
      setExportState(exported.value ? { status: 'done' } : { status: 'idle' })
    } catch (err) {
      if (activeJobMatches(cancellationOwner.current, identity)) return
      if (
        !activeJobMatches(activeJob.current, identity) ||
        !sameSession(currentSession.current, identity)
      )
        return
      shouldFinish = true
      setExportState({ status: 'error', message: normalizePublicError(err) })
    } finally {
      if (shouldFinish && activeJobMatches(activeJob.current, identity)) activeJob.current = null
    }
  }, [draft, format, session.revision, session.workspaceToken])

  const close = useCallback(() => {
    const element = dialog.current
    if (!element) return
    element.close()
    if (trigger?.isConnected) trigger.focus()
    onClose()
  }, [trigger, onClose])

  const handleCancel = useCallback(async () => {
    const identity = activeJob.current
    if (!identity) {
      close()
      return
    }
    cancellationOwner.current = identity
    setIsCancelling(true)
    try {
      await window.electronAPI.render.cancelExport(identity)
      if (
        !activeJobMatches(activeJob.current, identity) ||
        !activeJobMatches(cancellationOwner.current, identity) ||
        !sameSession(currentSession.current, identity)
      )
        return
      setIsCancelling(false)
      cancellationOwner.current = null
      activeJob.current = null
      setExportState({ status: 'idle' })
      close()
    } catch (error) {
      if (
        !activeJobMatches(activeJob.current, identity) ||
        !activeJobMatches(cancellationOwner.current, identity) ||
        !sameSession(currentSession.current, identity)
      )
        return
      setIsCancelling(false)
      setExportState({ status: 'error', message: normalizePublicError(error) })
    }
  }, [close])

  const footerAction = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (
      exportState.status !== 'idle' &&
      !isCancelling &&
      !dialog.current?.contains(document.activeElement)
    )
      footerAction.current?.focus()
  }, [exportState.status, isCancelling])
  const done = exportState.status === 'done'
  const hasActiveExport = activeJob.current !== null
  const pct =
    exportState.status === 'exporting'
      ? Math.round(exportState.progress.percent * 100)
      : exportState.status === 'done'
        ? 100
        : 0

  return (
    <dialog
      ref={dialog}
      aria-label={t('export.modalTitle')}
      onCancel={(event) => {
        event.preventDefault()
        if (!isCancelling) void handleCancel()
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (
          event.key !== 'Escape' ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          (event.target instanceof Element && event.target.closest('select'))
        )
          return
        event.preventDefault()
        if (!isCancelling) void handleCancel()
      }}
      style={{
        margin: 0,
        border: 0,
        padding: 0,
        width: '100vw',
        height: '100vh',
        maxWidth: 'none',
        maxHeight: 'none',
        color: 'inherit',
        position: 'fixed',
        inset: 0,
        backgroundColor: 'var(--color-scrim)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isCancelling) void handleCancel()
      }}
    >
      <div
        style={{
          background: 'var(--color-bg-secondary)',
          border: '1px solid var(--color-border)',
          borderRadius: 8,
          padding: 24,
          width: 360,
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        <header className="dialog-heading">
          <h2>{t('export.modalTitle')}</h2>
          <Button
            size="sm"
            aria-label={t('common.close')}
            disabled={isCancelling}
            onClick={() => void handleCancel()}
          >
            <Icon name="close" />
          </Button>
        </header>
        <p style={{ margin: 0, fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
          {t('export.help')}
        </p>

        {/* Format */}
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
            {t('export.format')}
          </span>
          <select
            value={format}
            onChange={(e) => setFormat(e.target.value as ProjectDraft['export']['format'])}
            disabled={hasActiveExport || done}
            className="dialog-field"
          >
            <option value="mp3">MP3</option>
            <option value="wav">WAV</option>
            <option value="flac">FLAC</option>
            <option value="aac">AAC</option>
          </select>
        </label>

        {/* Export uses the current track processing and output levels. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
            {t('export.trackProcessing')}
          </span>
        </div>

        {exportState.status === 'exporting' && (
          <div>
            <span role="status">{t('export.exporting')}</span>
            <span style={{ float: 'right' }}>{pct}%</span>
            <progress
              style={{ width: '100%', accentColor: 'var(--color-accent)' }}
              {...meterAttributes(t('export.exporting'), pct)}
              value={pct}
              max={100}
            />
          </div>
        )}
        {done && (
          <div role="status">
            <span aria-hidden="true" style={{ color: 'var(--color-success)' }}>
              ✓{' '}
            </span>
            {t('export.done')}
          </div>
        )}
        {exportState.status === 'error' && <TaskFailure message={exportState.message} />}
        <footer className="dialog-actions">
          <Button
            size="sm"
            ref={footerAction}
            variant={done ? 'primary' : 'secondary'}
            onClick={() => void handleCancel()}
            disabled={isCancelling}
          >
            {isCancelling
              ? t('export.cancelling')
              : hasActiveExport
                ? t('export.cancelExport')
                : exportState.status === 'idle'
                  ? t('common.cancel')
                  : t('common.close')}
          </Button>
          {!hasActiveExport && !done && (
            <Button size="sm" variant="primary" onClick={() => void handleExport()}>
              {t(exportState.status === 'error' ? 'export.tryAgain' : 'export.title')}
            </Button>
          )}
        </footer>
      </div>
    </dialog>
  )
}

function activeJobMatches(
  active: ActiveExportIdentity | null,
  candidate: ActiveExportIdentity,
): boolean {
  return (
    active?.jobId === candidate.jobId &&
    active.workspaceToken === candidate.workspaceToken &&
    active.revision === candidate.revision
  )
}

function sameSession(first: SessionPrecondition, second: SessionPrecondition): boolean {
  return first.workspaceToken === second.workspaceToken && first.revision === second.revision
}
