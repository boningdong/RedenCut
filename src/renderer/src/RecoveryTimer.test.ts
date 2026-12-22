import { expect, it, vi } from 'vitest'
import type { RendererSession, WorkspaceToken } from '@shared/session.types'
import { startRecoveryTimer } from './RecoveryTimer'
import { useEditorStore } from './stores/editor.store'

it('captures populated temporary and continuously edited sessions, retries and coalesces unchanged drafts', async () => {
  vi.useFakeTimers()
  const session: RendererSession = {
    workspaceToken: 'workspace' as WorkspaceToken,
    revision: 1,
    workspace: { kind: 'saved', displayName: 'Test', portable: true },
    sources: [],
    speechAnalyses: [],
    draft: {
      tracks: [],
      timelineBookmarks: [{ id: 'edit', label: 'Edit', time: 1, color: '#a88bd8' }],
      export: { format: 'mp3', targetLUFS: -16, truePeakDbTP: -1.5, sampleRate: 48000 },
    },
  }
  const capture = vi.fn(async () => {}).mockRejectedValueOnce(Error('disk full'))
  const failed = vi.fn()
  const stop = startRecoveryTimer(() => session.draft, capture, failed)
  const editor = useEditorStore.getState()
  try {
    editor.loadSession(session)
    await vi.advanceTimersByTimeAsync(10000)
    expect(capture).not.toHaveBeenCalled()
    editor.loadSession({ ...session, workspace: { ...session.workspace, kind: 'temporary' } })
    await vi.advanceTimersByTimeAsync(30000)
    expect(failed).toHaveBeenCalledOnce()
    expect(capture).toHaveBeenCalledTimes(2)
    editor.loadSession({ ...session, recovered: true })
    expect(useEditorStore.getState().isDirty).toBe(true)
    for (let i = 0; i < 20; i++) {
      editor.markEdited()
      await vi.advanceTimersByTimeAsync(1000)
    }
    expect(capture).toHaveBeenCalledTimes(4)
    expect(useEditorStore.getState().isDirty).toBe(true)
  } finally {
    stop()
    editor.reset()
    vi.useRealTimers()
  }
})
