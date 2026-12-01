import { expect, test } from 'vitest'
import { McpTestSession } from './support/McpTestSession'

test('closing Export returns focus to its opener after a cancelled picker and keyboard dismissal', async () => {
  const ui = new McpTestSession()
  try {
    await ui.start()
    await ui.call('redencut_prepare_dialog', {
      request: {
        purpose: 'import-audio',
        selection: { type: 'file', filename: 'mandarin-short-female.wav' },
      },
    })
    await ui.call('browser_click', { target: 'button:text-is("+ Add Track")' })
    const header = ui.page.locator('header')
    const opener = header.getByRole('button', { name: 'Export', exact: true })
    const save = header.getByRole('button', { name: 'Save', exact: true })
    const dialog = ui.page.getByRole('dialog', { name: 'Export Audio' })
    await expect.poll(() => opener.isEnabled()).toBe(true)

    await ui.call('browser_resize', { width: 920, height: 650 })
    await ui.call('browser_click', { target: 'header button:text-is("Export")' })
    await dialog.waitFor()
    await ui.screenshot('export-narrow')
    await ui.call('redencut_prepare_dialog', {
      request: { purpose: 'export-audio', selection: { type: 'cancel' } },
    })
    await ui.call('browser_click', { target: 'button:text-is("Export"):not(header button)' })
    await expect
      .poll(() => dialog.getByRole('button', { name: 'Export', exact: true }).isEnabled())
      .toBe(true)
    await ui.call('browser_click', { target: 'button:text-is("Cancel")' })
    await dialog.waitFor({ state: 'hidden' })
    await expect
      .poll(() => opener.evaluate((button) => button === document.activeElement))
      .toBe(true)
    await ui.screenshot('export-focus-narrow')

    await ui.call('browser_resize', { width: 1279, height: 769 })
    await ui.call('browser_press_key', { key: 'Shift+Tab' })
    await expect.poll(() => save.evaluate((button) => button === document.activeElement)).toBe(true)
    await ui.call('browser_press_key', { key: 'Tab' })
    await ui.call('browser_press_key', { key: 'Enter' })
    await dialog.waitFor()
    await ui.screenshot('export-normal')
    await ui.call('browser_press_key', { key: 'Tab' })
    await expect
      .poll(() =>
        dialog
          .getByRole('button', { name: 'Cancel', exact: true })
          .evaluate((button) => button === document.activeElement),
      )
      .toBe(true)
    await ui.call('browser_press_key', { key: 'Escape' })
    await dialog.waitFor({ state: 'hidden' })
    await expect
      .poll(() => opener.evaluate((button) => button === document.activeElement))
      .toBe(true)
    await ui.screenshot('export-focus-normal')
  } finally {
    await ui.close()
  }
}, 90_000)
