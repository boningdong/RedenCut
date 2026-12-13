import { create } from 'zustand'
import type { PublicMessage, SpeechProgress } from '@shared/publicMessages'
import type { SpeechBatchProgress, SpeechBatchSummary } from '@shared/speechBatch.types'

interface SpeechBatchState {
  failure: PublicMessage | null
  fail: (failure: PublicMessage) => void
  cancelled: boolean
  isGenerating: boolean
  generatingStatus: SpeechProgress | null
  progress: SpeechBatchProgress | null
  summary: SpeechBatchSummary | null
  initialPhase: SpeechBatchProgress['phase']
  begin: (phase?: SpeechBatchProgress['phase']) => void
  update: (status: SpeechProgress, progress?: SpeechBatchProgress) => void
  finish: (summary?: SpeechBatchSummary) => void
  finishCancelled: () => void
  dismissSummary: () => void
  reset: () => void
}
const initial = {
  initialPhase: 'text' as const,
  failure: null,
  cancelled: false,
  isGenerating: false,
  generatingStatus: null,
  progress: null,
  summary: null,
}
export const useSpeechBatchStore = create<SpeechBatchState>()((set) => ({
  ...initial,
  fail: (failure) => set({ failure }),
  begin: (initialPhase = 'text') => set({ ...initial, initialPhase, isGenerating: true }),
  update: (generatingStatus, progress) =>
    set((state) => ({ generatingStatus, progress: progress ?? state.progress })),
  finish: (summary) =>
    set({ isGenerating: false, generatingStatus: null, progress: null, summary: summary ?? null }),
  finishCancelled: () =>
    set({ isGenerating: false, generatingStatus: null, progress: null, cancelled: true }),
  dismissSummary: () => set({ summary: null, cancelled: false, failure: null }),
  reset: () => set(initial),
}))
