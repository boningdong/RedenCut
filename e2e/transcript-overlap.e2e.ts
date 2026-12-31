import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { McpTestSession } from './support/McpTestSession'

// Budget 300 seconds per sequential analysis, including UI checks and cleanup.
test('real track occurrences align locally and follow clip movement and undo', async () => {
  // The two real analyses can produce a trace of several hundred megabytes.
  const ui = new McpTestSession({ traceFlushTimeoutMs: 60_000 })
  try {
    await ui.start({ speechModels: true })
    const importAudio = async (expectedTracks: number, filename = 'mandarin-short-female.wav') => {
      await ui.call('redencut_prepare_dialog', {
        request: {
          purpose: 'import-audio',
          selection: { type: 'file', filename },
        },
      })
      await ui.call('browser_click', { target: 'button:text-is("+ Add Track")' })
      await expect
        .poll(() => ui.page.locator('.waveform-clip canvas').count(), { timeout: 40_000 })
        .toBe(expectedTracks)
      await expect
        .poll(() => ui.page.locator('[data-redencut-busy]').getAttribute('data-redencut-busy'))
        .toBe('false')
    }
    await importAudio(1)
    await ui.call('browser_click', { target: 'button:has-text("Generate")' })
    await ui.call('browser_click', {
      target: 'button:text-is("Start processing")',
    })
    await expect
      .poll(() => ui.page.locator('[data-testid="canonical-transcript"]').count(), {
        timeout: 240_000,
        interval: 500,
      })
      .toBe(1)
    await expect
      .poll(() => ui.page.locator('[data-redencut-busy]').getAttribute('data-redencut-busy'), {
        timeout: 240_000,
        interval: 500,
      })
      .toBe('false')
    await importAudio(2, 'mandarin-short-female.m4a')
    await expect.poll(() => ui.page.locator('canvas').count()).toBe(2)
    await ui.call('browser_click', { target: 'button:has-text("Generate")' })
    await ui.call('browser_click', { target: 'button:text-is("Start processing")' })
    const cards = ui.page.getByRole('region', { name: 'Simultaneous speech', exact: true })
    await expect.poll(() => cards.count(), { timeout: 240_000, interval: 500 }).toBeGreaterThan(0)
    await expect
      .poll(() => ui.page.locator('[data-redencut-busy]').getAttribute('data-redencut-busy'), {
        timeout: 240_000,
        interval: 500,
      })
      .toBe('false')
    const firstCard = cards.first()
    const oldStart = Number(await firstCard.getAttribute('data-overlap-start'))
    const movedClip = ui.page.locator('.waveform-clip').nth(1)
    const movedClipId = await movedClip.getAttribute('data-clip-id')
    const movedTrackId = await movedClip.evaluate((clip) =>
      clip.closest('[data-lane]')?.getAttribute('data-lane'),
    )
    if (!movedClipId || !movedTrackId) throw new Error('SECOND_CLIP_MISSING')
    const speech = ui.page.locator('[data-unit-kind="speech"][data-acoustic-editable="true"]')
    const readSpeech = () =>
      speech.evaluateAll((nodes) =>
        nodes.map((node) => {
          node.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
          const start = node.getAttribute('data-output-start')
          const end = node.getAttribute('data-output-end')
          node.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }))
          if (start === null || end === null) throw new Error('HOVER_TIMING_MISSING')
          return {
            key: node.getAttribute('data-word-key')!,
            track: node.getAttribute('data-track-id')!,
            start: Number(start),
            end: Number(end),
          }
        }),
      )
    const beforeSpeech = await readSpeech()
    const movedOccurrence = beforeSpeech.find((unit) => unit.track === movedTrackId)
    if (!movedOccurrence) throw new Error('SECOND_TRACK_SPEECH_MISSING')
    const movedStart = async () =>
      (await readSpeech()).find((unit) => unit.key === movedOccurrence.key)?.start ?? NaN

    await ui.call('browser_click', {
      target: 'section[aria-label="Simultaneous speech"] button:text-is("Align") >> nth=0',
    })
    expect(
      await firstCard
        .getByRole('button', { name: 'Align', exact: true })
        .getAttribute('aria-pressed'),
    ).toBe('true')
    expect(
      new Set(
        await firstCard
          .locator('[data-unit-kind="speech"]')
          .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-track-id'))),
      ).size,
    ).toBe(2)
    await ui.screenshot('two-track-alignment')

    const timeline = ui.page.locator('#waveform-timeline')
    const zero = await timeline.getByText('0s', { exact: true }).boundingBox()
    const one = await timeline.getByText('1s', { exact: true }).boundingBox()
    const second = await ui.page.locator('canvas').nth(1).boundingBox()
    if (!zero || !one || !second) throw new Error('VISIBLE_TIMELINE_GEOMETRY_MISSING')
    const dragX = second.x + 20
    const dragY = await ui.page.evaluate(
      ({ x, top, bottom, clipId }) => {
        for (let y = Math.ceil(top) + 2; y < Math.min(bottom, innerHeight); y += 3) {
          if (
            document
              .elementFromPoint(x, y)
              ?.closest('.waveform-clip')
              ?.getAttribute('data-clip-id') === clipId
          )
            return y
        }
        return null
      },
      { x: dragX, top: second.y, bottom: second.y + second.height, clipId: movedClipId },
    )
    if (dragY === null) throw new Error('SECOND_CLIP_NOT_VISIBLE_FOR_DRAG')
    await ui.call('browser_mouse_drag_xy', {
      startX: dragX,
      startY: dragY,
      endX: dragX + 5 * (one.x - zero.x),
      endY: dragY,
    })
    await expect.poll(movedStart).toBeCloseTo(movedOccurrence.start + 5, 1)
    const delta = (await movedStart()) - movedOccurrence.start
    // Independent real analyses may start at different times. The earliest overlap is
    // the first positive intersection, not the previous overlap plus the clip delta.
    const shifted = beforeSpeech.map((unit) => ({
      ...unit,
      start: unit.start + (unit.track === movedTrackId ? delta : 0),
      end: unit.end + (unit.track === movedTrackId ? delta : 0),
    }))
    const intersections = shifted.flatMap((a, index) =>
      shifted.slice(index + 1).flatMap((b) => {
        const start = Math.max(a.start, b.start)
        return a.track !== b.track && start < Math.min(a.end, b.end) ? [start] : []
      }),
    )
    if (intersections.length) {
      const expectedStart = Math.min(...intersections)
      await expect
        .poll(async () => Number(await cards.first().getAttribute('data-overlap-start')))
        .toBeCloseTo(expectedStart, 2)
    } else {
      await expect.poll(() => cards.count()).toBe(0)
    }
    await ui.screenshot('overlap-after-clip-move')
    await ui.call('browser_click', { target: 'button[aria-label="Undo"]' })
    await expect
      .poll(async () => Number(await cards.first().getAttribute('data-overlap-start')))
      .toBeCloseTo(oldStart, 2)
    await expect.poll(movedStart).toBeCloseTo(movedOccurrence.start, 2)
    await ui.screenshot('overlap-after-undo')

    // Save the disposable project before quit so no unsaved-project prompt is needed.
    const name = 'transcript-overlap.redencut'
    await ui.call('redencut_prepare_dialog', {
      request: { purpose: 'save-project', selection: { type: 'project', name } },
    })
    await ui.call('browser_click', { target: '.project-name' })
    await ui.call('browser_click', { target: 'role=menuitem[name="Save As"]' })
    const editor = ui.page.locator('[data-redencut-session-ready]')
    await expect
      .poll(
        async () => ({
          title: await ui.page.locator('header .project-name').innerText(),
          saved: existsSync(join(ui.directory, 'projects', name, 'project.json')),
          dirty: await editor.getAttribute('data-redencut-dirty'),
          busy: await editor.getAttribute('data-redencut-busy'),
        }),
        { timeout: 30_000, interval: 250 },
      )
      .toEqual({
        title: expect.stringContaining('transcript-overlap'),
        saved: true,
        dirty: 'false',
        busy: 'false',
      })
    expect(await ui.page.getByRole('alert').allInnerTexts()).toEqual([])
    await ui.screenshot('overlap-saved')
  } finally {
    await ui.close()
  }
}, 600_000)
