import { SUCCESS_DURATION_MS } from '../FeedbackDuration'
import { create } from 'zustand'
import type { ThemeFileResult } from '@shared/themes/ThemeTypes'

type LocalFailure = 'openFailed' | 'refreshFailed' | 'installFailed' | 'tooMany'
type Message = ThemeFileResult | { kind: LocalFailure }
export type ThemeOperation = 'open' | 'refresh' | 'install'
interface Presentation {
  key: number
  message: Message
}

export function needsThemeAttention(message: Message) {
  return (
    !('id' in message) ||
    message.scanFailed ||
    !!message.fallback ||
    !!message.issues.length ||
    !!message.warnings.length ||
    !!message.skipped ||
    (message.kind === 'install' && !message.installed)
  )
}

export function createThemeResultStore() {
  let lastReceived = 0
  let key = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  return create<{
    result: Presentation | null
    folderAction: Exclude<ThemeOperation, 'install'> | null
    pendingInstalls: number
    begin: (kind: ThemeOperation) => boolean
    end: (kind: ThemeOperation) => void
    receive: (result: ThemeFileResult) => void
    fail: (kind: LocalFailure) => void
    dismiss: () => void
  }>()((set, get) => {
    function publish(message: Message) {
      clearTimeout(timer)
      const result = { key: ++key, message }
      if (!needsThemeAttention(message))
        timer = setTimeout(() => {
          if (get().result === result) set({ result: null })
        }, SUCCESS_DURATION_MS)
      set({ result })
    }
    return {
      result: null,
      folderAction: null,
      pendingInstalls: 0,
      begin: (kind) => {
        // A drop has already been admitted by the pane. Main serializes it with a pending scan.
        if (kind === 'install') set((state) => ({ pendingInstalls: state.pendingInstalls + 1 }))
        else {
          if (get().folderAction || get().pendingInstalls) return false
          set({ folderAction: kind })
        }
        return true
      },
      end: (kind) => {
        if (kind === 'install') set((state) => ({ pendingInstalls: state.pendingInstalls - 1 }))
        else set({ folderAction: null })
      },
      receive: (result) => {
        if (result.id <= lastReceived) return
        lastReceived = result.id
        publish(result)
      },
      fail: (kind) => publish({ kind }),
      dismiss: () => {
        clearTimeout(timer)
        set({ result: null })
      },
    }
  })
}

export const useThemeResultStore = createThemeResultStore()
