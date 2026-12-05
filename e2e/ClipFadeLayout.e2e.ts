import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { requireContainerAudio } from '../harness/audio/AudioCapture'
import { McpTestSession } from './support/McpTestSession'

test('floating navigation takes covered hits and exposed clip controls remain usable', async () => {
  requireContainerAudio()
  const ui = new McpTestSession()
  const button = (name: string) => ui.page.getByRole('button', { name, exact: true })
  const audio = () => ui.page.getByRole('region', { name: 'Audio panel' })
  const navigationButton = (name: string) => audio().getByRole('button', { name, exact: true })
  const click = (target: string) => ui.call('browser_click', { target })
  const key = (key: string) => ui.call('browser_press_key', { key })
  const dialog = () => ui.page.getByRole('dialog', { name: 'Fade in', exact: true })
  const lastClip = () => ui.page.locator('.waveform-clip').last()
  const badge = () => button('Track 3 clip effects')
  const fadeIn = () => ui.page.getByRole('menuitem', { name: 'Fade in', exact: true })
  const boundsOf = async (control: ReturnType<typeof button>) => {
    const bounds = await control.boundingBox()
    if (!bounds) throw new Error(`CONTROL_NOT_VISIBLE: ${control}`)
    return bounds
  }
  const center = async (control: ReturnType<typeof button>) => {
    const bounds = await boundsOf(control)
    return {
      x: Math.round(bounds.x + bounds.width / 2),
      y: Math.round(bounds.y + bounds.height / 2),
    }
  }
  const centerClick = async (control: ReturnType<typeof button>) =>
    ui.call('browser_mouse_click_xy', await center(control))
  const observations: Record<string, unknown> = {}
  const resizeAudio = async (height: number) => {
    const panel = await boundsOf(audio())
    const divider = await boundsOf(ui.page.getByRole('separator', { name: /resize transcript/i }))
    const x = Math.round(divider.x + divider.width / 2)
    const y = Math.round(divider.y + divider.height / 2)
    const direction = panel.y < divider.y ? 1 : -1
    await ui.call('browser_mouse_drag_xy', {
      startX: x,
      startY: y,
      endX: x,
      endY: y + Math.round((height - panel.height) * direction),
    })
    await expect
      .poll(async () => Math.abs((await boundsOf(audio())).height - height))
      .toBeLessThan(1)
  }
  const scrollBody = () => audio().locator('.audio-scroll-body')
  const viewport = () => audio().locator('.audio-timeline-viewport')
  const moveTarget = async (target: ReturnType<typeof button>, point: { x: number; y: number }) => {
    const body = await boundsOf(scrollBody())
    const view = await boundsOf(viewport())
    const y = Math.round(body.y + body.height / 2)
    const initial = await center(target)
    await ui.call('browser_mouse_move_xy', { x: Math.round(body.x + 110), y })
    await ui.call('browser_mouse_wheel', { deltaX: 0, deltaY: initial.y - point.y })
    await expect.poll(async () => Math.abs((await center(target)).y - point.y)).toBeLessThan(2)
    await ui.call('browser_mouse_move_xy', { x: Math.round(view.x + 50), y })
    await ui.call('browser_mouse_wheel', { deltaX: initial.x - point.x, deltaY: 0 })
    await expect.poll(async () => Math.abs((await center(target)).x - point.x)).toBeLessThan(2)
  }
  const hitAtCenter = async (control: ReturnType<typeof button>) =>
    control.evaluate((el) => {
      const bounds = el.getBoundingClientRect()
      const hit = document.elementFromPoint(
        Math.round(bounds.x + bounds.width / 2),
        Math.round(bounds.y + bounds.height / 2),
      )
      return hit?.closest('button')?.getAttribute('aria-label')
    })
  const assertCoveredClick = async (control: ReturnType<typeof button>) => {
    const jump = navigationButton('Jump to playhead')
    const previousPan = await viewport().evaluate((el) => el.scrollLeft)
    expect(previousPan).toBeGreaterThan(0)
    await centerClick(control)
    await expect.poll(() => jump.evaluate((el) => el === document.activeElement)).toBe(true)
    await expect.poll(() => viewport().evaluate((el) => el.scrollLeft)).toBe(0)
    expect(await fadeIn().isVisible()).toBe(false)
  }
  const assertNavigationFits = async (layout: string, compact: boolean) => {
    const toolbar = await boundsOf(audio().locator('.feature-toolbar'))
    const body = await boundsOf(scrollBody())
    const view = await boundsOf(viewport())
    const scrollbar = await boundsOf(audio().locator('.audio-horizontal-scrollbar'))
    const nativeRail = await scrollBody().evaluate(
      (el: HTMLElement) => el.offsetWidth - el.clientWidth,
    )
    const jump = navigationButton('Jump to playhead')
    await centerClick(jump)
    const focusedButtons = []
    for (const [control, shortcut] of [
      ['Follow playback', 'Shift+Tab'],
      ['Jump to playhead', 'Tab'],
    ]) {
      await key(shortcut)
      const button = navigationButton(control)
      await expect.poll(() => button.evaluate((el) => el.matches(':focus-visible'))).toBe(true)
      const bounds = await boundsOf(button)
      const focus = await button.evaluate((el) => {
        const outline = getComputedStyle(el)
        return Math.max(0, parseFloat(outline.outlineWidth) + parseFloat(outline.outlineOffset))
      })
      expect(bounds.y - focus).toBeGreaterThanOrEqual(toolbar.y + toolbar.height)
      expect(bounds.y + bounds.height + focus).toBeLessThanOrEqual(scrollbar.y)
      expect(compact ? bounds.height <= 30 : bounds.height === 36).toBe(true)
      focusedButtons.push({ control, bounds, focus })
      await ui.screenshot(`${layout}-${control === 'Follow playback' ? 'follow' : 'jump'}`)
    }
    expect(Math.abs(body.x + body.width - toolbar.x - toolbar.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(body.x + body.width - nativeRail - view.x - view.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(scrollbar.x - view.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(scrollbar.width - view.width)).toBeLessThanOrEqual(1)
    observations[layout] = { toolbar, body, view, nativeRail, scrollbar, focusedButtons }
  }
  const dragTrim = async (trim: ReturnType<typeof button>) => {
    const { x, y } = await center(trim)
    await ui.call('browser_mouse_drag_xy', {
      startX: x,
      startY: y,
      endX: x - 40,
      endY: y,
    })
  }
  const assertClipHits = async (layout: string) => {
    const jump = navigationButton('Jump to playhead')
    const jumpPoint = await center(jump)
    const jumpBounds = await boundsOf(jump)
    const exposePoint = { x: Math.round(jumpBounds.x - 32), y: jumpPoint.y }
    const trim = lastClip().getByRole('button', { name: 'Trim clip end' })
    const width = async () => (await boundsOf(lastClip())).width

    await moveTarget(badge(), jumpPoint)
    expect(await hitAtCenter(badge())).toBe('Jump to playhead')
    const coveredBadge = await boundsOf(badge())
    await ui.screenshot(`covered-fx-${layout}`)
    await assertCoveredClick(badge())

    await moveTarget(trim, jumpPoint)
    expect(await hitAtCenter(trim)).toBe('Jump to playhead')
    const coveredTrim = await boundsOf(trim)
    const originalWidth = await width()
    await ui.screenshot(`covered-trim-${layout}`)
    await dragTrim(trim)
    expect(await width()).toBe(originalWidth)
    await assertCoveredClick(trim)
    expect(await width()).toBe(originalWidth)

    await moveTarget(trim, exposePoint)
    expect(await hitAtCenter(trim)).toBe('Trim clip end')
    const exposedTrim = await boundsOf(trim)
    await dragTrim(trim)
    await expect.poll(width).toBeLessThan(originalWidth)
    const trimmedWidth = await width()
    await key('Control+z')
    await expect.poll(width).toBe(originalWidth)

    await moveTarget(badge(), exposePoint)
    expect(await hitAtCenter(badge())).toBe('Track 3 clip effects')
    const exposedBadge = await boundsOf(badge())
    await centerClick(badge())
    await expect.poll(() => fadeIn().isVisible()).toBe(true)
    expect(await fadeIn().textContent()).toContain('✓')
    await ui.screenshot(`exposed-fx-${layout}`)
    await key('Escape')
    observations[layout] = {
      jumpBounds,
      coveredBadge,
      coveredTrim,
      exposedBadge,
      exposedTrim,
      originalWidth,
      trimmedWidth,
    }
  }
  const assertFocusedField = async (name: string, evidenceName = name) => {
    const observe = () =>
      dialog().evaluate((panel) => {
        const body = panel.querySelector('.clip-fade-popover-body')
        const field = document.activeElement
        if (!body || !(field instanceof HTMLElement) || !body.contains(field)) return null
        const fieldBox = field.getBoundingClientRect()
        const bodyBox = body.getBoundingClientRect()
        const style = getComputedStyle(field)
        return {
          control: field.matches('select') ? 'select' : field.getAttribute('type'),
          topGap: fieldBox.top - bodyBox.top,
          bottomGap: bodyBox.bottom - fieldBox.bottom,
          outline: style.outlineStyle !== 'none',
        }
      })
    await expect
      .poll(async () => {
        const focus = await observe()
        return Boolean(
          focus &&
          focus.control === name &&
          focus.outline &&
          focus.topGap >= 4 &&
          focus.bottomGap >= 4,
        )
      })
      .toBe(true)
    observations[evidenceName] = await observe()
    await ui.screenshot(`compact-focus-${evidenceName}`)
  }
  try {
    await ui.start()
    await ui.call('browser_resize', { width: 900, height: 600 })
    await resizeAudio(210)
    for (let count = 1; count <= 3; count++) {
      await ui.call('redencut_prepare_dialog', {
        request: {
          purpose: 'import-audio',
          selection: { type: 'file', filename: 'mandarin-short-female.wav' },
        },
      })
      await click('button:text-is("+ Add Track")')
      await expect.poll(() => ui.page.locator('.waveform-clip').count()).toBe(count)
    }
    await click('.waveform-clip canvas >> nth=2')
    await click('button[aria-label="Clip effects"]')
    await click('role=menuitem[name="Fade in"]')
    await click('.clip-fade-popover input[type="checkbox"]')
    await click('.clip-fade-popover button:text-is("Apply")')
    await expect.poll(() => badge().isVisible()).toBe(true)

    await assertNavigationFits('normal-layout', false)
    await assertClipHits('normal')

    const handle = await boundsOf(button('Drag Audio panel'))
    const transcript = await boundsOf(ui.page.getByRole('region', { name: 'Transcript panel' }))
    await ui.call('browser_mouse_drag_xy', {
      startX: Math.round(handle.x + handle.width / 2),
      startY: Math.round(handle.y + handle.height / 2),
      endX: Math.round(transcript.x + transcript.width / 2),
      endY: Math.round(transcript.y + transcript.height / 2),
    })
    await expect.poll(async () => (await boundsOf(audio())).y).toBeLessThan(transcript.y + 10)
    await resizeAudio(120)
    await assertNavigationFits('minimum', true)
    await assertClipHits('compact')
    await centerClick(badge())
    await click('role=menuitem[name="Fade in"]')
    await assertFocusedField('number')
    await key('Tab')
    await assertFocusedField('range')
    await key('Tab')
    await assertFocusedField('select')

    // Reflow while the curve has focus and keep its outline inside the body.
    await ui.call('browser_resize', { width: 1050, height: 665 })
    await ui.call('browser_resize', { width: 900, height: 600 })
    await assertFocusedField('select', 'select-after-resize')
    const target = await boundsOf(lastClip())
    const popover = await boundsOf(dialog())
    const scrollBody = await boundsOf(audio().locator('.audio-scroll-body'))
    const visibleClipTop = Math.max(scrollBody.y, target.y)
    expect(visibleClipTop - popover.y - popover.height).toBeGreaterThanOrEqual(7)
    observations.above = { target, popover, visibleClipTop }

    await ui.call('browser_mouse_move_xy', {
      x: 110,
      y: Math.round(scrollBody.y + scrollBody.height / 2),
    })
    await ui.call('browser_mouse_wheel', { deltaX: 0, deltaY: 650 })
    await expect.poll(() => dialog().count()).toBe(0)
    await ui.screenshot('anchor-fully-scrolled-away')

    await resizeAudio(171)
    await assertNavigationFits('former-breakpoint', true)
    const body = await boundsOf(audio().locator('.audio-editing-body'))
    const panel = await boundsOf(audio())
    const chromeHeight = panel.height - body.height
    await resizeAudio(101 + chromeHeight)
    await assertNavigationFits('transition-compact', true)
    await resizeAudio(103 + chromeHeight)
    await assertNavigationFits('transition-normal', false)
    await ui.call('redencut_stop', { discardUnsaved: true })
  } catch (error) {
    if (ui.directory) await ui.screenshot('failure').catch(() => {})
    throw error
  } finally {
    if (ui.directory) {
      writeFileSync(
        join(ui.directory, 'clip-fade-layout.json'),
        JSON.stringify(observations, null, 2),
      )
    }
    await ui.close()
  }
}, 120_000)
