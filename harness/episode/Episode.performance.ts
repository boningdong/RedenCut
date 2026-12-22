import { cpSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, vi } from 'vitest'
import type * as PlaywrightMcp from '@playwright/mcp'
import { TraceRecorder } from '../artifacts/TraceRecorder'
import { McpTestSession } from '../../e2e/support/McpTestSession'
import { instrument, observe, frame, changed } from './EpisodeProbe'
import { AudioCapture } from '../audio/AudioCapture'
import { recordedRms } from '../../e2e/audioAnalysis'
import { measureEdits } from './EpisodeEdits'
import { measureExport } from './EpisodeExport'
import { click, zoom } from './EpisodeControls'
import { timestampCorrections } from './EpisodePlayback'

// Full DOM snapshots for each pointer event overwhelm the 15k transcript nodes.
// Keep MCP input, explicit snapshots, screenshots and the per-frame observations.
vi.mock('@playwright/mcp', async (importOriginal) => {
  const real = await importOriginal<typeof PlaywrightMcp>()
  return {
    ...real,
    createConnection: (...args: Parameters<typeof real.createConnection>) =>
      real.createConnection(
        { ...args[0], snapshot: { mode: 'none' }, timeouts: { action: 12000, navigation: 10000 } },
        args[1],
      ),
  }
})

async function navigate(ui: McpTestSession) {
  const samples = []
  const bounds = await ui.page.locator('.audio-timeline-viewport').boundingBox()
  if (!bounds) throw new Error('Missing viewport')
  await ui.call('browser_mouse_move_xy', { x: bounds.x + 4, y: bounds.y + 12 })
  for (let i = 0; i < 3; i++) {
    for (const [deltaX, deltaY] of [
      [0, -120],
      [80, 0],
      [-80, 0],
      [0, 120],
    ]) {
      const before = await frame(ui.page)
      await ui.call('browser_mouse_wheel', { deltaX, deltaY })
      samples.push({ deltaX, deltaY, ...(await changed(ui.page, before, deltaX ? 4 : 5)) })
    }
  }
  return samples
}

async function leftEdge(ui: McpTestSession) {
  const bounds = await ui.page.locator('.audio-timeline-viewport').boundingBox()
  if (!bounds) throw new Error('Timeline missing')
  await ui.call('browser_mouse_move_xy', { x: bounds.x + 4, y: bounds.y + 12 })
  await ui.call('browser_mouse_wheel', { deltaX: -1000000, deltaY: 0 })
  await ui.page.waitForFunction(
    () => document.querySelector('.audio-timeline-viewport')!.scrollLeft === 0,
  )
}

async function details(ui: McpTestSession, label: string) {
  await ui.screenshot(label)
  return ui.page.evaluate(() => {
    const viewport = document.querySelector<HTMLElement>('.audio-timeline-viewport')!
    const box = viewport.getBoundingClientRect()
    const nodes = Array.from(document.querySelectorAll('.clip-redaction'))
    return {
      width: viewport.clientWidth,
      scroll: viewport.scrollLeft,
      extent: viewport.scrollWidth,
      zoom: document.querySelector('.zoom-level')!.textContent,
      canvases: document.querySelectorAll('.redaction-overview-canvas').length,
      mounted: nodes.length,
      visible: nodes.filter((n) => {
        const r = n.getBoundingClientRect()
        return r.left < box.right && r.right > box.left
      }).length,
      clips: document.querySelectorAll('.waveform-clip').length,
      words: document.querySelectorAll('[data-unit-kind="speech"]').length,
    }
  })
}

async function play(ui: McpTestSession) {
  const before = await frame(ui.page)
  await click(ui, 'button[title="Play (Space)"]')
  await ui.page.waitForFunction((t) => window.episodePlayer().time > t + 0.01, before[2], {
    timeout: 12000,
  })
  return changed(ui.page, before, 2)
}

async function pause(ui: McpTestSession) {
  await click(ui, 'button[title="Pause (Space)"]')
  await ui.page.waitForFunction(() => !window.episodePlayer().playing)
}

async function sustain(ui: McpTestSession) {
  let capture: AudioCapture | undefined
  try {
    const start = await play(ui)
    const bounds = await ui.page.locator('.audio-timeline-viewport').boundingBox()
    if (!bounds) throw new Error('Missing ruler')
    await ui.call('browser_mouse_click_xy', {
      x: bounds.x + Math.round(bounds.width / 4),
      y: bounds.y + 14,
    })
    await ui.page.waitForFunction(() => window.episodePlayer().time > 100, undefined, {
      timeout: 5000,
    })
    const seek = await ui.page.evaluate(() => {
      const first = window.episodeFrames.find((f) => f[2] > 100)
      if (!first) throw new Error('Seek did not land')
      return { position: first[2], at: window.episodeInput }
    })
    await ui.page.waitForFunction((t) => window.episodePlayer().time > t + 0.02, seek.position, {
      timeout: 5000,
    })
    const seekMs = await ui.page.evaluate(
      ({ position, at }) => window.episodeFrames.find((f) => f[2] > position + 0.02)![0] - at,
      seek,
    )
    const startOutput = (await frame(ui.page))[2]
    capture = await AudioCapture.start(ui.directory, 'preview')
    const before = await frame(ui.page)
    await ui.page.waitForFunction((t) => window.episodeFrames.at(-1)![0] - t >= 30000, before[0], {
      timeout: 40000,
    })
    const after = await frame(ui.page)
    await pause(ui)
    const rms = recordedRms(await capture.stop())
    const log = readFileSync(join(ui.directory, 'preview.capture.log'), 'utf8')
    return {
      start,
      seek,
      seekMs,
      before,
      after,
      rms,
      capture: { startOutput, timestampCorrections: timestampCorrections(log) },
      diagnostics: await ui.page.evaluate(() => window.episodePlayer()),
    }
  } finally {
    await capture?.stop()
  }
}

test('episode', async () => {
  vi.spyOn(TraceRecorder.prototype, 'start').mockResolvedValue(undefined)
  const variant = process.env.EPISODE_VARIANT!
  const root = process.env.EPISODE_ROOT!
  const target = process.env.EPISODE_RESULT!
  const name = `${variant}.redencut`
  const ui = new McpTestSession()
  const report: Record<string, unknown> = {
    variant,
    build: instrument(),
    manifest: JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')),
  }
  const step = (stage: string) => {
    console.error(stage)
    writeFileSync(join(ui.directory, 'observations.json'), JSON.stringify({ ...report, stage }))
  }
  try {
    await ui.start()
    report.directory = ui.directory
    await ui.call('browser_resize', { width: 1440, height: 1000 })
    mkdirSync(join(ui.directory, 'projects'), { recursive: true })
    cpSync(join(root, name), join(ui.directory, 'projects', name), { recursive: true })
    step('open')
    await ui.call('redencut_prepare_dialog', {
      request: { purpose: 'open-project', selection: { type: 'project', name } },
    })
    await ui.call('browser_click', { target: '.project-name' })
    await ui.call('browser_click', { target: 'role=menuitem[name="Open Project"]' })
    await ui.page.locator('[data-acoustic-editable="true"]').first().waitFor({ timeout: 120000 })
    await ui.page.locator('.redaction-overview-canvas').first().waitFor({ timeout: 30000 })
    await observe(ui.page)
    const preview = ui.page.locator('button[aria-label="Preview Mode"]')
    if ((await preview.getAttribute('aria-pressed')) !== 'true')
      await ui.call('browser_click', { target: 'button[aria-label="Preview Mode"]' })
    report.overview = await details(ui, 'overview')
    step('overview navigation')
    report.pausedOverview = await navigate(ui)
    report.playStart = await play(ui)
    report.playingOverview = await navigate(ui)
    await pause(ui)
    step('close navigation')
    await click(ui, 'button[aria-label="Skip to start"]')
    await zoom(ui, 'in')
    await leftEdge(ui)
    report.close = await details(ui, 'close')
    report.pausedClose = await navigate(ui)
    report.resume = await play(ui)
    report.playingClose = await navigate(ui)
    await pause(ui)
    await click(ui, 'button[aria-label="Skip to start"]')
    await leftEdge(ui)
    step('drags')
    report.edits = await measureEdits(ui)
    await leftEdge(ui)
    step('preview')
    report.preview = await sustain(ui)
    report.frames = await ui.page.evaluate(() => window.episodeFrames)
    step('export')
    report.export = await measureExport(ui, root, variant)
    step('complete')
  } catch (error) {
    if (ui.directory) {
      await ui.screenshot('failed').catch(() => {})
      report.error = String(error)
      report.frames = await ui.page.evaluate(() => window.episodeFrames).catch(() => [])
      step('failed')
    }
    throw error
  } finally {
    await ui.close()
  }
  writeFileSync(target, JSON.stringify(report), { flag: 'wx' })
})
