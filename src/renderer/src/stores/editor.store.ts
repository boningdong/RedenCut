import { create } from 'zustand'
import type { RendererSession } from '@shared/session.types'

export interface EditorSelection {
  origin: 'timeline' | 'transcript' | 'clip'
  trackId: string | null
  start: number
  end: number
}

export type TimeBasis = 'edit' | 'playback'

interface EditorState {
  session: RendererSession | null
  isDirty: boolean
  localEditRevision: number
  selection: EditorSelection | null
  previewMode: boolean
  timeBasis: TimeBasis
  loadSession: (session: RendererSession, preserveDirty?: boolean) => void
  markEdited: () => void
  acknowledgeSave: (session: RendererSession, capturedLocalEditRevision: number) => boolean
  setSelection: (selection: EditorSelection | null) => void
  togglePreviewMode: () => void
  toggleTimeBasis: () => void
  reset: () => void
}

const initialState = {
  session: null as RendererSession | null,
  isDirty: false,
  localEditRevision: 0,
  selection: null as EditorSelection | null,
  previewMode: true,
  timeBasis: 'playback' as TimeBasis,
}

export const useEditorStore = create<EditorState>()((set, get) => ({
  ...initialState,

  loadSession: (session, preserveDirty = false) =>
    set((state) => ({
      session,
      isDirty: !!session.recovered || (preserveDirty && state.isDirty),
      localEditRevision: state.localEditRevision,
    })),

  markEdited: () =>
    set((state) => ({ isDirty: true, localEditRevision: state.localEditRevision + 1 })),

  acknowledgeSave: (session, capturedLocalEditRevision) => {
    const state = get()
    const unchanged = state.localEditRevision === capturedLocalEditRevision
    set({
      session:
        unchanged || !state.session
          ? session
          : {
              ...session,
              draft: state.session.draft,
            },
      isDirty: !!session.recovered || (!unchanged && state.isDirty),
    })
    return unchanged
  },

  setSelection: (selection) => set({ selection }),
  togglePreviewMode: () =>
    set(({ previewMode }) => ({
      previewMode: !previewMode,
      timeBasis: previewMode ? 'edit' : 'playback',
    })),
  toggleTimeBasis: () =>
    set(({ timeBasis }) => ({ timeBasis: timeBasis === 'edit' ? 'playback' : 'edit' })),
  reset: () => set({ ...initialState }),
}))
