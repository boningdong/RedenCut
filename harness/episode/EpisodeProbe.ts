import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { requireContainerAudio } from '../audio/AudioCapture'

// Instrument only the disposable Docker build, before Electron loads it.
export function instrument() {
  requireContainerAudio()
  const assets = '/workspace/out/renderer/assets'
  const files = readdirSync(assets).filter((name) => /^index-.*\.js$/.test(name))
  if (files.length !== 1) throw new Error('Expected one renderer entry')
  const path = join(assets, files[0])
  const original = readFileSync(path, 'utf8')
  let bundle = original
  const insert = (pattern: RegExp, code: string) => {
    if (bundle.match(pattern)?.length !== 1)
      throw new Error(`Missing or ambiguous probe: ${pattern}`)
    bundle = bundle.replace(pattern, `$&\n${code}\n`)
  }
  insert(
    /class WorkletAudioPlayer \{\s+constructor\([^\n]+\) \{/g,
    'window.episodePlayer = () => ({time:this.currentTime,playing:this.isPlaying(),...this.getDiagnostics()});',
  )
  insert(
    /function buildRedactionOverview\(\{[^}]+\}\) \{/g,
    'window.episodeBuilds = (window.episodeBuilds || 0) + 1;',
  )
  insert(
    /function redactionDetail\([^)]*\) \{/g,
    'window.episodeDetails = (window.episodeDetails || 0) + 1;',
  )
  writeFileSync(path, bundle)
  const digest = (s: string) => createHash('sha256').update(s).digest('hex')
  return { renderer: digest(original), instrumented: digest(bundle) }
}

declare global {
  interface Window {
    episodePlayer: () => { time: number; playing: boolean; underruns: number }
    episodeBuilds: number
    episodeDetails: number
    episodeFrames: number[][]
    episodeInput: number
    episodeWheel: number
    episodeClick: number
    episodeDrag: number[][]
    episodeTarget: HTMLElement | null
  }
}

export async function observe(page: Page) {
  await page.evaluate(() => {
    const viewport = document.querySelector<HTMLElement>('.audio-timeline-viewport')!
    const head = viewport.querySelector<HTMLElement>(
      '[style*="var(--color-playhead)"][style*="z-index: 30"]',
    )!
    if (!head || !window.episodePlayer || !window.episodeDetails)
      throw new Error('Missing measurement target')
    window.episodeFrames = []
    window.episodeDrag = []
    window.addEventListener(
      'wheel',
      (e) => {
        window.episodeWheel = e.timeStamp
      },
      true,
    )
    window.addEventListener(
      'click',
      (e) => {
        window.episodeClick = e.timeStamp
      },
      true,
    )
    for (const name of ['wheel', 'pointermove', 'pointerdown', 'click', 'keydown']) {
      window.addEventListener(
        name,
        (e) => {
          window.episodeInput = e.timeStamp
        },
        true,
      )
    }
    const tick = () => {
      if (window.episodeTarget) {
        const t = window.episodeTarget
        window.episodeDrag.push([
          performance.now(),
          window.episodeInput,
          Number(t.dataset.sourceStart),
          Number(t.dataset.sourceEnd),
        ])
      }
      const p = window.episodePlayer()
      const heap = (performance as Performance & { memory: { usedJSHeapSize: number } }).memory
        .usedJSHeapSize
      window.episodeFrames.push([
        performance.now(),
        parseFloat(head.style.left),
        p.time,
        p.underruns,
        viewport.scrollLeft,
        viewport.scrollWidth,
        window.episodeBuilds ?? 0,
        window.episodeDetails,
        heap,
      ])
      requestAnimationFrame(tick)
    }
    tick()
  })
}

export async function frame(page: Page) {
  return page.evaluate(() => window.episodeFrames.at(-1)!)
}

export async function changed(page: Page, before: number[], column: number) {
  await page.waitForFunction(
    ({ previous, column }) => {
      const last = window.episodeFrames.at(-1)!
      return last[column] !== previous
    },
    { previous: before[column], column },
    { timeout: 5000 },
  )
  return page.evaluate(
    ({ before, column }) => {
      const event = column === 2 ? window.episodeClick : window.episodeWheel
      const first = window.episodeFrames.find((f) => f[0] >= event && f[column] !== before[column])!
      return { before: before[column], after: first[column], at: first[0], ms: first[0] - event }
    },
    { before, column },
  )
}
