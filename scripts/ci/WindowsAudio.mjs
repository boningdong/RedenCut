import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import runtime from '../../src/main/runtime/AppRuntimeLocator.ts'
import project from '../../src/shared/ProjectTypes.ts'
import { sha256File } from '../runtime/RuntimeIntegrity.mjs'
import { withWindowsEditor } from './WindowsElectron.mjs'

const fixture = realpathSync('e2e/fixtures/audio/mandarin-short-female.wav')
const originalHash = await sha256File(fixture)
const sampleRate = 48000
const cuts = [3, 8]

function measure(path) {
  const pcm = execFileSync(
    runtime.getFfmpegPath(),
    ['-v', 'error', '-i', path, '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', '-'],
    { maxBuffer: 4 * 1024 * 1024, timeout: 30000 },
  )
  const duration = pcm.length / (2 * sampleRate)
  // Exclude the split edges to allow for pointer rounding and encoder boundaries.
  const peaks = cuts.concat(duration).map((end, index) => {
    const start = cuts[index - 1] ?? 0
    let peak = 0
    for (let i = Math.ceil((start + 0.2) * sampleRate); i < (end - 0.2) * sampleRate; i++) {
      peak = Math.max(peak, Math.abs(pcm.readInt16LE(i * 2)))
    }
    return peak
  })
  console.log(path, { duration, peaks })
  return { duration, peaks }
}

function prepare(directory, generation, purpose, path, format) {
  const dialogs = join(directory, `generation-${generation}`, 'dialogs')
  mkdirSync(dialogs, { recursive: true })
  const parent = realpathSync(dirname(path))
  writeFileSync(join(dialogs, 'pending.json'), JSON.stringify({ purpose, path, parent, format }), {
    flag: 'wx',
  })
}

async function clips(page, count) {
  await page
    .locator('.waveform-clip canvas[data-waveform-ready="true"]')
    .nth(count - 1)
    .waitFor()
  assert.equal(await page.locator('.track-header').count(), 1)
  const observed = await page.locator('.waveform-clip').evaluateAll((elements) =>
    elements
      .map(({ dataset, style }) => ({
        id: dataset.clipId,
        audioSourceId: dataset.audioSourceId,
        sourceStart: Number(dataset.sourceStart),
        sourceEnd: Number(dataset.sourceEnd),
        muted: dataset.muted === 'true',
        left: parseFloat(style.left),
      }))
      .sort((a, b) => a.sourceStart - b.sourceStart),
  )
  console.log('Track clips', observed)
  assert.equal(observed.length, count)
  return observed
}

async function edit(page) {
  const timeline = page.locator('#waveform-timeline')
  const zero = await timeline.getByText('0s', { exact: true }).boundingBox()
  const one = await timeline.getByText('1s', { exact: true }).boundingBox()
  const canvas = page.locator('.waveform-clip canvas:visible')
  for (const [index, seconds] of cuts.entries()) {
    await canvas.nth(index).click()
    await timeline.click({ position: { x: seconds * (one.x - zero.x), y: 10 } })
    await page.keyboard.press('s')
    await canvas.nth(index + 1).waitFor()
  }
  await canvas.nth(1).click()
  await page.keyboard.press('m')
  await page.locator('.waveform-clip[data-muted="true"]').waitFor()
  const edited = await clips(page, 3)
  assert.deepEqual(
    edited.map((clip) => clip.muted),
    [false, true, false],
  )
  for (const [index, seconds] of cuts.entries()) {
    assert.ok(Math.abs(edited[index].sourceEnd - seconds) < 0.1)
    assert.equal(edited[index].sourceEnd, edited[index + 1].sourceStart)
  }
  return edited
}

async function verifySaved(root, edited) {
  const saved = project.ProjectFileSchema.parse(
    JSON.parse(readFileSync(join(root, 'project.json'), 'utf8')),
  )
  assert.equal(saved.tracks.length, 1)
  const sources = Object.values(saved.audioSources)
  assert.equal(sources.length, 1)
  const [source] = sources
  assert.equal(source.location.mode, 'copy')
  const media = join(root, source.location.path)
  assert.equal(await sha256File(media), originalHash)
  console.log('Copied media SHA-256', originalHash)
  const savedClips = saved.tracks[0].clips
    .map(({ id, audioSourceId, sourceStart, sourceEnd, outputStart, muted }) => {
      assert.equal(audioSourceId, source.id)
      assert.equal(outputStart, sourceStart)
      return { id, audioSourceId, sourceStart, sourceEnd, muted }
    })
    .sort((a, b) => a.sourceStart - b.sourceStart)
  assert.deepEqual(
    savedClips,
    edited.map(({ left, ...clip }) => clip),
  )
  return media
}

async function exportWav(page) {
  await page.locator('header button:text-is("Export")').click()
  const dialog = page.getByRole('dialog', { name: 'Export Audio', exact: true })
  await dialog.locator('label:has-text("Format") select').selectOption('wav')
  await dialog.locator('footer button:text-is("Export")').click()
  await dialog
    .getByRole('status')
    .filter({ hasText: 'Export complete' })
    .waitFor({ timeout: 30000 })
  await dialog.locator('footer button:text-is("Close")').click()
}

const original = measure(fixture)
assert.ok(original.peaks.every((peak) => peak > 100))
await withWindowsEditor(async (launch, directory) => {
  const root = join(realpathSync(directory), 'edited.redencut')
  const output = join(realpathSync(directory), 'edited.wav')
  let edited
  let media
  await launch(1, async (page) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.getByRole('button', { name: 'Set up later', exact: true }).click()
    prepare(directory, 1, 'import-audio', fixture)
    await page.locator('button:text-is("+ Add Track")').click()
    await clips(page, 1)
    edited = await edit(page)
    prepare(directory, 1, 'save-project', root)
    await page.locator('.project-name').click()
    await page.getByRole('menuitem', { name: 'Save', exact: true }).click()
    await page.locator('.project-name').filter({ hasText: 'edited' }).waitFor()
    media = await verifySaved(root, edited)
  })
  await launch(2, async (page) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    prepare(directory, 2, 'open-project', realpathSync(root))
    await page.locator('.project-name').click()
    await page.getByRole('menuitem', { name: 'Open Project' }).click()
    assert.deepEqual(await clips(page, 3), edited)
    prepare(directory, 2, 'export-audio', output, 'wav')
    await exportWav(page)
    const result = measure(output)
    assert.ok(Math.abs(result.duration - original.duration) <= 1 / sampleRate)
    assert.equal(result.peaks[1], 0)
    assert.ok(result.peaks[0] > 100 && result.peaks[2] > 100)
    assert.equal(await sha256File(media), originalHash)
    assert.equal(await sha256File(fixture), originalHash)
  })
})
