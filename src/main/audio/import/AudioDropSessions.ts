import { randomUUID } from 'node:crypto'
import { basename, extname, isAbsolute } from 'node:path'
import type { BrowserWindow, WebContents } from 'electron'
import {
  AudioDropChannels,
  type AudioDropGesture,
  type AudioDropPoint,
  type AudioDropRegions,
} from '../../../shared/AudioDropTypes'
import type { WorkspaceToken } from '../../../shared/session.types'
import { dragAudioFileIdentity, supportedAudioImportExtensions } from './DragAudioFile'
import { probeAudio } from './probeAudio'

export type AudioDropInput =
  | { kind: 'enter'; path: string; files?: readonly string[]; point: AudioDropPoint }
  | { kind: 'move' | 'release'; point: AudioDropPoint }
  | { kind: 'leave' | 'cancel' }

export type AudioDropSource = (
  window: BrowserWindow,
  dispatch: (event: AudioDropInput) => boolean,
  accepts: (point: AudioDropPoint) => boolean,
) => () => void

interface ActiveDrag {
  id: string
  path: string
  workspaceToken: WorkspaceToken
  abort: AbortController
  point: AudioDropPoint
  duration?: number
  fileIdentity?: string
  regions: AudioDropRegions['regions']
  releasedAt?: number
}

export class AudioDropSessions {
  private readonly active = new Map<number, ActiveDrag>()

  constructor(private readonly workspaceToken: () => WorkspaceToken | undefined) {}

  connect(window: BrowserWindow, source: AudioDropSource): void {
    const sender = window.webContents
    const disconnect = source(
      window,
      (event) => this.input(sender, event),
      (point) => this.accepts(sender, point),
    )
    sender.on('render-process-gone', () => this.clear(sender))
    sender.once('destroyed', () => {
      disconnect()
      this.clear(sender)
    })
  }

  setRegions(sender: WebContents, input: AudioDropRegions): void {
    const active = this.active.get(sender.id)
    if (active?.id === input.id && active.releasedAt === undefined) active.regions = input.regions
  }

  claim(sender: WebContents, id: string, workspaceToken: WorkspaceToken) {
    const active = this.active.get(sender.id)
    if (
      active?.id !== id ||
      active.workspaceToken !== workspaceToken ||
      active.releasedAt === undefined ||
      Date.now() - active.releasedAt > 5000 ||
      !active.fileIdentity ||
      !active.duration
    )
      return null
    this.clear(sender)
    return { path: active.path, duration: active.duration, fileIdentity: active.fileIdentity }
  }

  private send(sender: WebContents, gesture: AudioDropGesture): void {
    if (!sender.isDestroyed()) sender.send(AudioDropChannels.Gesture, gesture)
  }

  private clear(sender: WebContents): void {
    const active = this.active.get(sender.id)
    if (!active) return
    this.active.delete(sender.id)
    active.abort.abort()
    this.send(sender, { kind: 'clear', id: active.id })
  }

  private accepts(sender: WebContents, { x, y }: AudioDropPoint): boolean {
    const active = this.active.get(sender.id)
    return (
      !!active &&
      active.workspaceToken === this.workspaceToken() &&
      active.releasedAt === undefined &&
      active.regions.some(
        (region) =>
          y >= region.top &&
          y < region.bottom &&
          x >= region.left &&
          (x < region.right || (region.includeRight && x === region.right)),
      )
    )
  }

  private input(sender: WebContents, event: AudioDropInput): boolean {
    if (event.kind === 'enter') {
      this.clear(sender)
      const workspaceToken = this.workspaceToken()
      if (
        !workspaceToken ||
        !isAbsolute(event.path) ||
        !supportedAudioImportExtensions.includes(extname(event.path).slice(1).toLowerCase())
      )
        return false
      const active: ActiveDrag = {
        id: randomUUID(),
        path: event.path,
        point: event.point,
        regions: [],
        workspaceToken,
        abort: new AbortController(),
      }
      this.active.set(sender.id, active)
      void this.probe(sender, active)
      return false
    }
    const active = this.active.get(sender.id)
    if (!active) return false
    if (
      event.kind === 'leave' ||
      event.kind === 'cancel' ||
      active.workspaceToken !== this.workspaceToken()
    ) {
      this.clear(sender)
      return false
    }
    if (active.releasedAt !== undefined || !('point' in event)) return false
    active.point = event.point
    if (event.kind === 'move') {
      this.publish(sender, active, 'hover')
      return this.accepts(sender, event.point)
    }
    if (!this.accepts(sender, event.point)) {
      this.clear(sender)
      return false
    }
    active.releasedAt = Date.now()
    this.publish(sender, active, 'release')
    const expiry = setTimeout(() => {
      if (this.active.get(sender.id) === active) this.clear(sender)
    }, 5000)
    expiry.unref()
    return true
  }

  private publish(sender: WebContents, active: ActiveDrag, kind: 'hover' | 'release'): void {
    if (!active.duration) return
    this.send(sender, {
      id: active.id,
      kind,
      point: active.point,
      duration: active.duration,
      displayName: basename(active.path),
    })
  }

  private async probe(sender: WebContents, active: ActiveDrag): Promise<void> {
    const timeout = setTimeout(() => active.abort.abort(), 3000)
    try {
      const identity = await dragAudioFileIdentity(active.path)
      if (!identity) return
      const metadata = await probeAudio(active.path, active.abort.signal)
      if (
        !Number.isFinite(metadata.durationSeconds) ||
        metadata.durationSeconds <= 0 ||
        (await dragAudioFileIdentity(active.path)) !== identity ||
        active.abort.signal.aborted ||
        active.workspaceToken !== this.workspaceToken()
      )
        return
      active.fileIdentity = identity
      active.duration = metadata.durationSeconds
      this.publish(sender, active, 'hover')
    } catch {
      // Hovering unreadable or unsupported files does not invoke the import error UI.
    } finally {
      clearTimeout(timeout)
      if (!active.duration && this.active.get(sender.id) === active) this.clear(sender)
    }
  }
}
