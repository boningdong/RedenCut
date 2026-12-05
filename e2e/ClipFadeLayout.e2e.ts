import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { requireContainerAudio } from '../harness/audio/AudioCapture'
import { McpTestSession } from './support/McpTestSession'

test('the right-edge fade badge and compact above-clip settings remain usable', async () => {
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
  const centerClick = async (control: ReturnType<typeof button>) => {
    const bounds = await boundsOf(control)
    await ui.call('browser_mouse_click_xy', {
      x: Math.round(bounds.x + bounds.width / 2),
      y: Math.round(bounds.y + bounds.height / 2),
    })
  }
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
  const assertRightEdgeHits = async (layout: string) => {
    const follow = navigationButton('Follow playback')
    const jump = navigationButton('Jump to playhead')
    const scrollBody = await boundsOf(audio().locator('.audio-scroll-body'))
    const followBounds = await boundsOf(follow)
    const badgeBeforeScroll = await boundsOf(badge())
    const followCenter = followBounds.y + followBounds.height / 2
    await ui.call('browser_mouse_move_xy', {
      x: Math.round(scrollBody.x + 110),
      y: Math.round(scrollBody.y + scrollBody.height / 2),
    })
    await ui.call('browser_mouse_wheel', {
      deltaX: 0,
      deltaY: Math.round(badgeBeforeScroll.y + badgeBeforeScroll.height / 2 - followCenter),
    })
    await expect
      .poll(async () => {
        const bounds = await boundsOf(badge())
        return Math.abs(bounds.y + bounds.height / 2 - followCenter)
      })
      .toBeLessThan(followBounds.height / 2)

    const viewport = await boundsOf(audio().locator('.audio-timeline-viewport'))
    const badgeBounds = await boundsOf(badge())
    const jumpBounds = await boundsOf(jump)
    expect(viewport.x + viewport.width - badgeBounds.x - badgeBounds.width).toBeLessThan(24)
    expect(badgeBounds.x + badgeBounds.width).toBeLessThanOrEqual(viewport.x + viewport.width)
    expect(followBounds.x).toBeGreaterThan(viewport.x + viewport.width)
    expect(jumpBounds.x).toBe(followBounds.x)
    expect(jumpBounds.y).toBeGreaterThanOrEqual(followBounds.y + followBounds.height)
    observations[layout] = { scrollBody, viewport, badgeBounds, followBounds, jumpBounds }
    await ui.screenshot(`right-edge-${layout}`)

    // Screen coordinates exercise the actual hit targets, with no locator-driven scrolling.
    await centerClick(badge())
    await expect.poll(() => fadeIn().isVisible()).toBe(true)
    expect(await fadeIn().textContent()).toContain('✓')
    await key('Escape')
    await centerClick(jump)
    await expect.poll(() => jump.evaluate((el) => el === document.activeElement)).toBe(true)
    await centerClick(follow)
    expect(await follow.getAttribute('aria-pressed')).toBe('true')
    await centerClick(follow)
    expect(await follow.getAttribute('aria-pressed')).toBe('false')
  }
  const assertNavigationFits = async (layout: string, compact: boolean) => {
    const toolbar = await boundsOf(audio().locator('.feature-toolbar'))
    const scrollBody = await boundsOf(audio().locator('.audio-scroll-body'))
    const viewport = await boundsOf(audio().locator('.audio-timeline-viewport'))
    const scrollbar = await boundsOf(audio().locator('.audio-horizontal-scrollbar'))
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
      expect(bounds.x - focus).toBeGreaterThanOrEqual(scrollBody.x + scrollBody.width)
      expect(compact ? bounds.height <= 30 : bounds.height === 36).toBe(true)
      focusedButtons.push({ control, bounds, focus })
      await ui.screenshot(`${layout}-${control === 'Follow playback' ? 'follow' : 'jump'}`)
    }
    expect(Math.abs(scrollbar.x - viewport.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(scrollbar.width - viewport.width)).toBeLessThanOrEqual(1)
    observations[layout] = { toolbar, scrollBody, viewport, scrollbar, focusedButtons }
  }
  const assertEndTrimHit = async (layout: string) => {
    const trim = await boundsOf(lastClip().getByRole('button', { name: 'Trim clip end' }))
    const follow = await boundsOf(navigationButton('Follow playback'))
    const viewport = await boundsOf(audio().locator('.audio-timeline-viewport'))
    const before = await boundsOf(lastClip())
    const x = Math.round(trim.x + trim.width / 2)
    const y = Math.round(trim.y + trim.height / 2)
    expect(viewport.x + viewport.width - x).toBeGreaterThanOrEqual(0)
    expect(viewport.x + viewport.width - x).toBeLessThanOrEqual(8)
    expect(y).toBeGreaterThanOrEqual(follow.y)
    expect(y).toBeLessThan(follow.y + follow.height)
    await ui.screenshot(`end-trim-${layout}`)
    await ui.call('browser_mouse_drag_xy', {
      startX: x,
      startY: y,
      endX: x - 24,
      endY: y,
    })
    await expect.poll(async () => (await boundsOf(lastClip())).width).toBeLessThan(before.width)
    const trimmed = await boundsOf(lastClip())
    await key('Control+z')
    await expect.poll(async () => (await boundsOf(lastClip())).width).toBe(before.width)
    observations[`trim-${layout}`] = { trim, follow, viewport, x, y, before, trimmed }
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

    await assertRightEdgeHits('normal')
    await assertEndTrimHit('normal')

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
    await assertRightEdgeHits('compact')
    await assertNavigationFits('minimum', true)
    await assertEndTrimHit('compact')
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
