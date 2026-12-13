import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { AudioCapture, requireContainerAudio } from '../harness/audio/AudioCapture'
import { readAudioSamples, rmsWindows } from './audioAnalysis'
import {
  alignMonitor,
  compareClipAudio,
  expectedLinearFade,
  fadeSeconds,
  lastAudibleWindow,
  sampleRate,
} from './ClipFadeAudioEvidence'
import { McpTestSession } from './support/McpTestSession'

const filename = 'mandarin-short-female.wav'
const startButton = 'button[aria-label="Skip to start"]'
const playButton = 'button[aria-label="Play"]'
const pauseButton = 'button[aria-label="Pause"]'
const previewButton = 'button[aria-label="Preview Mode"]'
const enabled = '.clip-fade-popover input[type="checkbox"]'

test('clip fades change recorded playback and exported samples only after Apply', async () => {
  requireContainerAudio()
  const ui = new McpTestSession()
  const evidence: Record<string, unknown> = { captures: {}, exports: {} }
  const analysisPath = () => join(ui.directory, 'clip-fade-audio-analysis.json')
  const saveAnalysis = () => writeFileSync(analysisPath(), JSON.stringify(evidence, null, 2))
  const click = (target: string) => ui.call('browser_click', { target })
  const clock = () => ui.page.getByRole('button', { name: /jump to time/i }).innerText()
  const openFade = async (direction: 'in' | 'out') => {
    await click('button[aria-label="Clip effects"]')
    await click(`role=menuitem[name="Fade ${direction}"]`)
    await expect
      .poll(() => ui.page.getByRole('dialog', { name: `Fade ${direction}` }).isVisible())
      .toBe(true)
  }
  const applyFade = async (direction: 'in' | 'out') => {
    await openFade(direction)
    await click(enabled)
    await ui.call('browser_type', {
      target: '.clip-fade-popover input[type="number"]',
      text: String(fadeSeconds),
    })
    await click('.clip-fade-popover button:text-is("Apply")')
    await expect.poll(() => ui.page.locator('.clip-fade-popover').count()).toBe(0)
  }
  let capture: AudioCapture | undefined
  try {
    await ui.start()
    await ui.call('redencut_prepare_dialog', {
      request: { purpose: 'import-audio', selection: { type: 'file', filename } },
    })
    await click('button:text-is("+ Add Track")')
    await expect.poll(() => ui.page.locator('.waveform-clip canvas').count()).toBe(1)
    await click('.waveform-clip canvas')
    if ((await ui.page.locator(previewButton).getAttribute('aria-pressed')) === 'true')
      await click(previewButton)

    const source = readAudioSamples(join('e2e', 'fixtures', 'audio', filename))
    const recordings = evidence.captures as Record<string, unknown>
    const record = async (label: string, duringPlayback?: () => Promise<void>) => {
      await click(startButton)
      await expect.poll(clock).toBe('00:00.00')
      capture = await AudioCapture.start(ui.directory, label)
      await click(playButton)
      await expect.poll(() => ui.page.locator(pauseButton).isVisible()).toBe(true)
      const preview = (await ui.page.locator(previewButton).getAttribute('aria-pressed')) === 'true'
      await duringPlayback?.()
      await expect
        .poll(() => ui.page.locator(playButton).isVisible(), { timeout: 18_000 })
        .toBe(true)
      const end = await clock()
      // Retain the buffered device samples and a short post-roll of observed silence.
      await wait(350)
      const path = await capture.stop()
      capture = undefined
      const { samples, after, offsetFrames, strength, alignedWindows, tail } = alignMonitor(
        source,
        readAudioSamples(path),
      )
      const afterPeak = Math.max(0, ...rmsWindows(after))
      recordings[label] = {
        preview,
        end,
        offsetFrames,
        strength,
        afterPeak,
        alignedWindows,
        tail,
      }
      saveAnalysis()
      expect(strength).toBeGreaterThan(0.85)
      for (const window of alignedWindows) {
        expect(window.parts.filter((part) => part.complete).length).toBeGreaterThanOrEqual(2)
      }
      expect(tail.complete).toBe(true)
      expect(after.length).toBeGreaterThanOrEqual(4800)
      expect(afterPeak).toBeLessThan(0.006)
      return { samples, end }
    }

    const exported = evidence.exports as Record<string, unknown>
    const exportWav = async (name: string) => {
      await click('header button:text-is("Export")')
      await ui.call('browser_select_option', {
        target: 'label:has-text("Format") select',
        values: ['wav'],
      })
      await ui.call('redencut_prepare_dialog', {
        request: {
          purpose: 'export-audio',
          selection: { type: 'export', filename: `${name}.wav`, format: 'wav' },
        },
      })
      await click('button:text-is("Export"):not(header button)')
      await expect
        .poll(() => ui.page.getByText('Export complete', { exact: true }).isVisible(), {
          timeout: 30_000,
        })
        .toBe(true)
      await ui.screenshot(`export-${name}`)
      await click('button:text-is("Close")')
      return readAudioSamples(join(ui.directory, 'exports', `${name}.wav`))
    }

    const dry = await record('dry')
    const dryRepeat = await record('dry-repeat')
    const referenceLevels = compareClipAudio(dry.samples, dry.samples, dryRepeat.samples)
    const repeatError = Math.max(
      ...referenceLevels.map((window) => Math.abs(1 - window.observedRatio)),
    )
    const tolerance = Math.max(0.02, repeatError * 3)
    evidence.dryRepeat = { referenceLevels, tolerance }
    saveAnalysis()
    expect(referenceLevels.every((window) => window.matchedParts >= 2)).toBe(true)
    expect(repeatError).toBeLessThan(0.035)

    const expectedEnd = lastAudibleWindow(dry.samples)
    const verifyRecording = async (
      label: string,
      head: boolean,
      tail: boolean,
      duringPlayback?: () => Promise<void>,
    ) => {
      const recorded = await record(label, duringPlayback)
      const expected = expectedLinearFade(dry.samples, head, tail)
      const levels = compareClipAudio(dry.samples, expected, recorded.samples)
      const lastAudibleError = lastAudibleWindow(recorded.samples) - lastAudibleWindow(expected)
      recordings[`${label}-comparison`] = { levels, lastAudibleError, dryLastAudible: expectedEnd }
      saveAnalysis()
      expect(recorded.end).toBe(dry.end)
      expect(Math.abs(lastAudibleError) / sampleRate).toBeLessThan(0.06)
      for (const window of levels) {
        expect(window.matchedParts).toBeGreaterThanOrEqual(2)
        expect(window.referenceRms).toBeGreaterThan(0.01)
        expect(Math.abs(window.observedRatio - window.expectedRatio)).toBeLessThan(tolerance)
      }
    }

    const dryExport = await exportWav('dry')
    expect(dryExport.length / sampleRate).toBeCloseTo(13.5)
    await applyFade('in')
    await applyFade('out')
    await ui.screenshot('fades-saved')
    await verifyRecording('saved-preview-off', true, true)
    const fadedExport = await exportWav('faded-preview-off')
    await click(previewButton)
    await verifyRecording('saved-preview-on', true, true)
    const previewExport = await exportWav('faded-preview-on')
    const exportLevels = compareClipAudio(
      dryExport,
      expectedLinearFade(dryExport, true, true),
      fadedExport,
    )
    exported.dry = { frames: dryExport.length }
    exported.faded = { frames: fadedExport.length, levels: exportLevels }
    exported.preview = { frames: previewExport.length }
    saveAnalysis()
    expect(fadedExport.length).toBe(dryExport.length)
    expect(previewExport.length).toBe(fadedExport.length)
    expect(previewExport.every((sample, index) => sample === fadedExport[index])).toBe(true)
    for (const window of exportLevels) {
      expect(window.referenceRms).toBeGreaterThan(0.01)
      expect(Math.abs(window.observedRatio - window.expectedRatio)).toBeLessThan(0.002)
    }

    await verifyRecording('draft-disabled', true, true, async () => {
      await openFade('out')
      await click(enabled)
      expect(
        await ui.page.locator('.clip-fade-overlay path.clip-fade-contour').getAttribute('d'),
      ).not.toMatch(/M[^M]*M/)
      const at = await clock()
      expect(Number(at.split(':').at(-1))).toBeLessThan(10.5)
      expect(await ui.page.locator(pauseButton).isVisible()).toBe(true)
      expect(
        await ui.page.locator(enabled).evaluate((element) => element === document.activeElement),
      ).toBe(true)
      evidence.draftOpenedAt = at
      const snapshot = await ui.call('browser_snapshot')
      writeFileSync(
        join(ui.directory, 'draft-while-playing.json'),
        JSON.stringify(snapshot.content, null, 2),
      )
      await ui.screenshot('draft-while-playing')
    })
    expect(await ui.page.locator('.clip-fade-popover').isVisible()).toBe(true)
    await click('.clip-fade-popover button:text-is("Cancel")')
    await openFade('out')
    await click(enabled)
    await click('.clip-fade-popover button:text-is("Apply")')
    await verifyRecording('disable-applied', true, false)
    await click('button[aria-label="Undo"]')
    await verifyRecording('disable-undone', true, true)
    await click('button[aria-label="Undo"]')
    await click('button[aria-label="Undo"]')
    await verifyRecording('original-applies-undone', false, false)
    await ui.call('redencut_stop', { discardUnsaved: true })
  } catch (error) {
    if (ui.directory) {
      saveAnalysis()
      writeFileSync(join(ui.directory, 'e2e-failure.txt'), String(error))
      await ui.screenshot('failure').catch(() => {})
    }
    throw error
  } finally {
    try {
      await capture?.stop()
    } finally {
      await ui.close()
    }
  }
}, 240_000)
