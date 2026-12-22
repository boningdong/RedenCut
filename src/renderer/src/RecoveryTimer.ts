import { needsProjectSave } from '@shared/ProjectSaveState'
import type { ProjectDraft, ProjectMutationRequest } from '@shared/session.types'
import { useEditorStore } from './stores/editor.store'

export function startRecoveryTimer(
  draft: () => ProjectDraft | null,
  capture: (request: ProjectMutationRequest) => Promise<void>,
  failed: (reason: unknown) => void,
) {
  let protectedRevision: string | undefined
  let pending = false
  let stopped = false
  const tick = async () => {
    const { session, isDirty, localEditRevision } = useEditorStore.getState()
    if (pending || !session || !needsProjectSave(session, isDirty)) return
    const { workspaceToken, revision } = session
    const identity = `${workspaceToken}:${revision}:${localEditRevision}`
    if (identity === protectedRevision) return
    const current = draft()
    if (!current) return
    pending = true
    try {
      await capture({ workspaceToken, revision, draft: current })
      protectedRevision = identity
    } catch (reason) {
      if (!stopped && useEditorStore.getState().session === session) failed(reason)
    } finally {
      pending = false
    }
  }
  const timer = setInterval(() => void tick(), 10_000)
  return () => {
    stopped = true
    clearInterval(timer)
  }
}
