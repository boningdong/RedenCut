import type { McpTestSession } from '../../e2e/support/McpTestSession'
import { click, zoom } from './EpisodeControls'

export async function measureEdits(ui: McpTestSession) {
  const overlay = ui.page.locator('[data-redaction-id="host-long-cut-0"]')
  const edits = []
  for (const action of ['move', 'start', 'end']) {
    for (const cancel of [false, true, false, true]) {
      const box = await overlay.boundingBox()
      if (!box) throw new Error('Missing redaction')
      const x = box.x + (action === 'move' ? box.width / 2 : action === 'start' ? 2 : box.width - 2)
      const y = box.y + box.height * 0.65
      const read = () =>
        overlay.evaluate((el) => [
          Number(el.getAttribute('data-source-start')),
          Number(el.getAttribute('data-source-end')),
        ])
      const original = await read()
      await ui.call('browser_mouse_move_xy', { x, y })
      await ui.call('browser_mouse_down')
      await overlay.evaluate((el) => {
        window.episodeTarget = el as HTMLElement
        window.episodeDrag = []
      })
      const samples = []
      for (const dx of [6, 10, 14]) {
        const previous = await read()
        await ui.call('browser_mouse_move_xy', { x: x + dx, y })
        await ui.page.waitForFunction(
          (previous) =>
            window.episodeDrag.some(
              ([, input, start, end]) =>
                input === window.episodeInput && (start !== previous[0] || end !== previous[1]),
            ),
          previous,
          { timeout: 3000 },
        )
        const sample = await ui.page.evaluate((previous) => {
          const changed = window.episodeDrag.find(
            ([, input, start, end]) =>
              input === window.episodeInput && (start !== previous[0] || end !== previous[1]),
          )
          if (!changed) throw new Error('No live redaction change')
          return [changed[0] - changed[1], changed[2], changed[3], changed[0]]
        }, previous)
        samples.push(sample)
      }
      if (cancel) {
        await ui.call('browser_press_key', { key: 'Escape' })
        await ui.page.waitForFunction(
          (original) =>
            window.episodeDrag.some(
              ([, input, start, end]) =>
                input === window.episodeInput && start === original[0] && end === original[1],
            ),
          original,
          { timeout: 3000 },
        )
      }
      const cancellation = cancel
        ? await ui.page.evaluate((original) => {
            const first = window.episodeDrag.find(
              ([, input, start, end]) =>
                input === window.episodeInput && start === original[0] && end === original[1],
            )
            if (!first) throw new Error('Cancellation did not restore bounds')
            return first[0] - first[1]
          }, original)
        : null
      await ui.page.evaluate(() => {
        window.episodeTarget = null
      })
      await ui.call('browser_mouse_up')
      const released = await read()
      const finalSample = samples.at(-1)!
      const [start, end] = original
      const movedStart = finalSample[1] > start
      const movedEnd = finalSample[2] > end
      if (
        movedStart !== (action !== 'end') ||
        movedEnd !== (action !== 'start') ||
        (!cancel && released.some((value, i) => value !== finalSample[i + 1]))
      )
        throw new Error(`Unexpected ${action} geometry`)
      if (!cancel) await ui.call('browser_press_key', { key: 'Control+z' })
      const restored = await read()
      if (
        restored.some((n, i) => n !== original[i]) ||
        (!cancel && released.every((n, i) => n === original[i]))
      )
        throw new Error('Edit did not commit or restore')
      edits.push({ action, cancel, original, samples, released, restored, cancellation })
    }
  }
  await click(ui, '[data-redaction-id="host-long-cut-0"] button[aria-pressed]')
  await zoom(ui, 'out')
  if ((await overlay.getAttribute('data-selected')) !== 'true')
    throw new Error('Active detail lost at overview')
  await ui.screenshot('active-overview')
  return edits
}
