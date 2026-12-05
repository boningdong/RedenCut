import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { requireContainerAudio } from '../harness/audio/AudioCapture'
import { McpTestSession } from './support/McpTestSession'

test('the right-edge fade badge and compact above-clip settings remain usable', async () => {
  requireContainerAudio()
  const ui = new McpTestSession()
  const button = (name: string) => ui.page.getByRole('button', { name, exact: true })
  const click = (target: string) => ui.call('browser_click', { target })
  const key = (key: string) => ui.call('browser_press_key', { key })
  const dialog = () => ui.page.getByRole('dialog', { name: 'Fade in', exact: true })
  const firstClip = () => ui.page.locator('.waveform-clip').first()
  const badge = () => button('Track 1 clip effects')
  const centerClick = async (control: ReturnType<typeof button>) => {
    const bounds = await control.boundingBox()
    if (!bounds) throw new Error('CONTROL_NOT_VISIBLE')
    await ui.call('browser_mouse_click_xy', {
      x: Math.round(bounds.x + bounds.width / 2),
      y: Math.round(bounds.y + bounds.height / 2),
    })
  }
  const observations: Record<string, unknown> = {}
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
    await click('.waveform-clip canvas >> nth=0')
    await click('button[aria-label="Clip effects"]')
    await click('role=menuitem[name="Fade in"]')
    await click('.clip-fade-popover input[type="checkbox"]')
    await click('.clip-fade-popover button:text-is("Apply")')
    await expect.poll(() => badge().isVisible()).toBe(true)

    // Click actual screen coordinates without scrolling the badge into view first.
    const viewport = await ui.page.locator('.audio-timeline-viewport').boundingBox()
    const badgeBounds = await badge().boundingBox()
    const jumpBounds = await button('Jump to playhead').boundingBox()
    if (!viewport || !badgeBounds || !jumpBounds) throw new Error('TIMELINE_CONTROLS_NOT_VISIBLE')
    expect(viewport.x + viewport.width - badgeBounds.x - badgeBounds.width).toBeLessThan(24)
    expect(jumpBounds.y).toBeGreaterThan(badgeBounds.y + badgeBounds.height)
    observations.rightEdge = { viewport, badgeBounds, jumpBounds }
    await ui.screenshot('right-edge-badge-and-navigation')
    await centerClick(badge())
    await expect
      .poll(() => ui.page.getByRole('menuitem', { name: 'Fade in' }).isVisible())
      .toBe(true)
    await key('Escape')
    await centerClick(button('Jump to playhead'))
    await expect
      .poll(() => button('Jump to playhead').evaluate((el) => el === document.activeElement))
      .toBe(true)
    await centerClick(button('Follow playback'))
    expect(await button('Follow playback').getAttribute('aria-pressed')).toBe('true')
    await centerClick(button('Follow playback'))

    const handle = await button('Drag Audio panel').boundingBox()
    const transcript = await ui.page.getByRole('region', { name: 'Transcript panel' }).boundingBox()
    if (!handle || !transcript) throw new Error('WORKSPACE_PANELS_NOT_VISIBLE')
    await ui.call('browser_mouse_drag_xy', {
      startX: Math.round(handle.x + handle.width / 2),
      startY: Math.round(handle.y + handle.height / 2),
      endX: Math.round(transcript.x + transcript.width / 2),
      endY: Math.round(transcript.y + transcript.height / 2),
    })
    await expect.poll(async () => (await firstClip().boundingBox())?.y ?? 600).toBeLessThan(170)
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
    const target = await firstClip().boundingBox()
    const popover = await dialog().boundingBox()
    if (!target || !popover) throw new Error('OPEN_SETTINGS_NOT_VISIBLE')
    expect(target.y - popover.y - popover.height).toBeGreaterThanOrEqual(7)
    observations.above = { target, popover }

    await ui.call('browser_mouse_move_xy', {
      x: 110,
      y: Math.round(target.y + 24),
    })
    await ui.call('browser_mouse_wheel', { deltaX: 0, deltaY: 650 })
    await expect.poll(() => dialog().count()).toBe(0)
    await ui.screenshot('anchor-fully-scrolled-away')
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
