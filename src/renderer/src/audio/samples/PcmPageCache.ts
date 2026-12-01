export const PCM_PAGE_BYTES = 256 * 1024
const PCM_CACHE_BYTES = 8 * 1024 * 1024
const MAX_FETCHES = 4

interface PendingPage {
  controller: AbortController
  promise: Promise<Uint8Array>
  readers: number
}

/** The cache belongs to one player; aborting a reader never cancels another live reader. */
export class PcmPageCache {
  private readonly pages = new Map<string, Uint8Array>()
  private readonly pending = new Map<string, PendingPage>()
  private readonly waiting = new Set<() => void>()
  private bytes = 0
  private fetching = 0

  async read(
    key: string,
    fetchPage: (signal: AbortSignal) => Promise<Uint8Array>,
    signal: AbortSignal,
  ): Promise<Uint8Array> {
    signal.throwIfAborted()
    const cached = this.pages.get(key)
    if (cached) {
      this.pages.delete(key)
      this.pages.set(key, cached)
      return cached
    }
    let pending = this.pending.get(key)
    if (!pending || pending.controller.signal.aborted) {
      const controller = new AbortController()
      const promise = this.fetchWithLimit(fetchPage, controller.signal)
        .then((page) => {
          controller.signal.throwIfAborted()
          this.pages.set(key, page)
          this.bytes += page.byteLength
          while (this.bytes > PCM_CACHE_BYTES) {
            const oldest = this.pages.entries().next().value!
            this.pages.delete(oldest[0])
            this.bytes -= oldest[1].byteLength
          }
          return page
        })
        .finally(() => {
          if (this.pending.get(key)?.controller === controller) this.pending.delete(key)
        })
      pending = { controller, promise, readers: 0 }
      this.pending.set(key, pending)
    }
    const entry = pending
    entry.readers++
    let abort = () => {}
    try {
      return await new Promise<Uint8Array>((resolve, reject) => {
        abort = () => reject(signal.reason)
        signal.addEventListener('abort', abort, { once: true })
        void entry.promise.then(resolve, reject)
      })
    } finally {
      signal.removeEventListener('abort', abort)
      if (--entry.readers === 0) entry.controller.abort()
    }
  }

  clear(): void {
    this.pages.clear()
    this.bytes = 0
    for (const entry of this.pending.values()) entry.controller.abort()
    this.pending.clear()
  }

  private async fetchWithLimit(
    fetchPage: (signal: AbortSignal) => Promise<Uint8Array>,
    signal: AbortSignal,
  ): Promise<Uint8Array> {
    while (this.fetching >= MAX_FETCHES) {
      await new Promise<void>((resolve, reject) => {
        const wake = () => {
          this.waiting.delete(wake)
          signal.removeEventListener('abort', abort)
          resolve()
        }
        const abort = () => {
          this.waiting.delete(wake)
          reject(signal.reason)
        }
        this.waiting.add(wake)
        signal.addEventListener('abort', abort, { once: true })
      })
      signal.throwIfAborted()
    }
    this.fetching++
    try {
      return await fetchPage(signal)
    } finally {
      this.fetching--
      for (const wake of this.waiting) wake()
    }
  }
}
