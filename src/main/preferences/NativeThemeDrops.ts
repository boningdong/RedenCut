import type { WebContents } from 'electron'
import type { AudioDropInput, AudioDropSource } from '../audio/import/AudioDropSessions'
import type { AudioDropPoint } from '../../shared/AudioDropTypes'
import { ThemeChannels, type ThemePaneBounds } from '../../shared/themes/ThemeTypes'

interface PaneRegistration {
  bounds: ThemePaneBounds
  clearHover(): void
}

export class NativeThemeDrops {
  private readonly panes = new Map<number, PaneRegistration>()

  constructor(
    private readonly install: (files: readonly string[]) => Promise<unknown>,
    private readonly reportError: (error: unknown) => void,
  ) {}

  setPane(sender: WebContents, bounds: ThemePaneBounds): void {
    const pane = this.panes.get(sender.id)
    if (!pane) return
    pane.bounds = bounds
    if (!bounds) pane.clearHover()
  }

  wrap(source: AudioDropSource): AudioDropSource {
    return (window, audio, acceptsAudio) => {
      const sender = window.webContents
      let gesture: Extract<AudioDropInput, { kind: 'enter' }> | undefined
      let hovering = false
      let audioEntered = false
      const setHover = (next: boolean) => {
        if (next === hovering) return
        hovering = next
        if (!sender.isDestroyed()) sender.send(ThemeChannels.Hover, next)
      }
      const finish = () => {
        setHover(false)
        gesture = undefined
        audioEntered = false
      }
      const pane: PaneRegistration = { bounds: null, clearHover: () => setHover(false) }
      this.panes.set(sender.id, pane)
      const insidePane = ({ x, y }: AudioDropPoint) => {
        const bounds = pane.bounds
        return (
          !!bounds && x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom
        )
      }
      const beginAudio = (point: AudioDropPoint) => {
        if (!gesture || (gesture.files?.length ?? 1) !== 1 || audioEntered) return
        audioEntered = true
        audio({ ...gesture, point })
      }
      const detach = source(
        window,
        (event) => {
          if (event.kind === 'enter') {
            if (audioEntered) audio({ kind: 'leave' })
            finish()
            gesture = event
          }
          if (!('point' in event)) {
            if (audioEntered) audio(event)
            finish()
            return false
          }
          if (!gesture) return false
          const overPane = insidePane(event.point)
          if (overPane) {
            if (audioEntered) audio({ kind: 'leave' })
            audioEntered = false
          }
          if (event.kind === 'release') {
            const files = gesture.files ?? [gesture.path]
            const accepted = overPane || (audioEntered && audio(event))
            finish()
            if (overPane) void this.install(files).catch(this.reportError)
            return accepted
          }
          setHover(overPane)
          if (overPane) return true
          beginAudio(event.point)
          return event.kind === 'move' && audioEntered && audio(event)
        },
        (point) => !!gesture && (insidePane(point) || (audioEntered && acceptsAudio(point))),
      )
      const reset = () => {
        pane.bounds = null
        if (audioEntered) audio({ kind: 'leave' })
        finish()
      }
      const onNavigate = (
        _event: Electron.Event,
        _url: string,
        _inPlace: boolean,
        isMainFrame: boolean,
      ) => {
        if (isMainFrame) reset()
      }
      sender.on('did-start-navigation', onNavigate)
      sender.on('render-process-gone', reset)
      return () => {
        sender.removeListener('did-start-navigation', onNavigate)
        sender.removeListener('render-process-gone', reset)
        this.panes.delete(sender.id)
        detach()
      }
    }
  }
}
