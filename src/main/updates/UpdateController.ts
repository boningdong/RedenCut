import type { UpdateAction, UpdateSnapshot, UpdateTarget } from '../../shared/UpdateTypes'
import { releasePage } from './ReleaseFeed'
import { appLogger } from '../logging/AppLogger'

export interface UpdateSource {
  check(): Promise<UpdateTarget | null>
  stage(progress: (percent: number) => void): Promise<void>
  open(url: string): Promise<void>
  install(): void
}

export class UpdateController {
  private state: UpdateSnapshot
  private timer?: ReturnType<typeof setInterval>
  private checking?: Promise<void>
  private attempt = 0
  private manual = false
  private dismissed = new Set<string>()
  constructor(
    current: string,
    private source: UpdateSource,
    private publish: (snapshot: UpdateSnapshot) => void,
    private restart: (install: () => void) => void,
  ) {
    this.state = { current, revision: 0, target: null, phase: 'idle', progress: 0, notice: null }
  }
  get snapshot() {
    return this.state
  }
  start() {
    if (this.timer) return
    this.timer = setInterval(() => void this.check(), 24 * 60 * 60 * 1000)
    void this.check()
  }
  stop() {
    clearInterval(this.timer)
  }
  private change(next: Partial<UpdateSnapshot>) {
    this.state = { ...this.state, ...next, revision: this.state.revision + 1 }
    this.publish(this.state)
  }
  async check(manual = false) {
    if (this.state.phase === 'downloading' || this.state.phase === 'ready') {
      if (manual) this.change({ notice: 'details' })
      return
    }
    this.manual ||= manual
    this.checking ??= this.refresh()
    return this.checking
  }
  private async refresh() {
    try {
      const target = await this.source.check()
      if (!target)
        this.change({ target: null, phase: 'idle', notice: this.manual ? 'current' : null })
      else
        this.change({
          target,
          phase: 'available',
          notice: this.manual || !this.dismissed.has(target.version) ? 'details' : null,
        })
    } catch {
      appLogger.warn('Release check failed')
      if (this.manual) this.change({ notice: 'checkFailed' })
    } finally {
      this.manual = false
      this.checking = undefined
    }
  }
  async action(action: UpdateAction, version: string | undefined) {
    const { target, phase } = this.state
    if (version !== target?.version) return
    if (action === 'dismiss') {
      if (target) this.dismissed.add(target.version)
      this.change({ notice: null })
    } else if (target && action === 'notes') {
      try {
        await this.source.open(releasePage(target.version))
      } catch {
        appLogger.warn('Release notes could not be opened')
        if (this.state.target === target) this.change({ notice: 'notesFailed' })
      }
    } else if (target && action === 'restart' && phase === 'ready') {
      this.change({ notice: null })
      this.restart(() => this.source.install())
    } else if (target && action === 'download' && phase === 'available') {
      if (this.checking) {
        await this.checking
        if (this.state.target?.version !== version || this.state.phase !== 'available') return
      }
      const attempt = ++this.attempt
      this.change({ phase: 'downloading', progress: 0, notice: null })
      try {
        const stage = this.source.stage((percent) => {
          if (
            attempt === this.attempt &&
            this.state.phase === 'downloading' &&
            Number.isFinite(percent)
          )
            this.change({ progress: Math.min(100, Math.max(0, Math.floor(percent))) })
        })
        await stage
        this.change({ phase: 'ready', progress: 100 })
      } catch {
        appLogger.warn('Update download or native staging failed')
        this.change({ phase: 'available', notice: 'downloadFailed', progress: 0 })
      }
    }
  }
}
