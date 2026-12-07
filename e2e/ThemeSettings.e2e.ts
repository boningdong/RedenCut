import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { McpTestSession } from './support/McpTestSession'

async function stageThemes(ui: McpTestSession, names: string[]) {
  const directory = join(ui.directory, 'user-data', 'themes')
  await mkdir(directory, { recursive: true })
  await Promise.all(
    names.map((name, index) => {
      const id = `custom-${String(index).padStart(2, '0')}`
      return writeFile(
        join(directory, `${id}.theme.json`),
        JSON.stringify({ version: 1, id, name, base: 'light', colors: {} }),
      )
    }),
  )
}

async function openTheme(ui: McpTestSession, locale: string) {
  await ui.call('browser_click', { target: 'button[aria-label="Settings"]' })
  await ui.call('browser_select_option', { target: 'dialog select', values: [locale] })
  await expect.poll(() => ui.page.locator('html').getAttribute('lang')).toBe(locale)
  await ui.call('browser_click', { target: 'dialog button[data-value="theme"]' })
}

test.each(['en', 'zh-CN'] as const)('long names fit their theme cards in %s', async (locale) => {
  const ui = new McpTestSession()
  try {
    await ui.start()
    const names = [
      'Long custom preview: detailed tone notes for long-form recording',
      'W'.repeat(80),
      '中文主题长名称'.repeat(10),
    ]
    await stageThemes(ui, names)
    await openTheme(ui, locale)
    await ui.call('browser_click', { target: '.theme-actions button:last-child' })
    const previews = ui.page.locator('.theme-previews')
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 900, height: 600 },
    ]) {
      await ui.call('browser_resize', viewport)
      await ui.call('browser_click', { target: `.theme-card[aria-label="${names[2]}"]` })
      await expect
        .poll(() => previews.evaluate((node) => node.scrollWidth))
        .toBe(await previews.evaluate((node) => node.clientWidth))
      for (const name of names) {
        const card = previews.getByRole('button', { name, exact: true })
        expect(
          await card.evaluate((node) => {
            const bounds = node.getBoundingClientRect()
            const text = document.createRange()
            text.selectNodeContents(node.querySelector('.theme-card-label > span:first-child')!)
            return Array.from(text.getClientRects()).every(
              (line) => line.left >= bounds.left && line.right <= bounds.right,
            )
          }),
        ).toBe(true)
      }
      await ui.screenshot(`theme-names-${locale}-${viewport.width}x${viewport.height}`)
    }
  } finally {
    await ui.close()
  }
})

test.each(['en', 'zh-CN'] as const)('Escape closes Theme after Refresh in %s', async (locale) => {
  const ui = new McpTestSession()
  try {
    await ui.start()
    await openTheme(ui, locale)
    await stageThemes(
      ui,
      Array.from({ length: 24 }, (_, index) => `Refresh fixture ${index}`),
    )
    const refreshSelector = '.theme-actions button:last-child'
    await ui.call('browser_click', { target: refreshSelector })
    await expect
      .poll(() => ui.page.locator('.theme-feedback [role="status"]').textContent())
      .toBe(locale === 'en' ? 'Theme files refreshed.' : '主题文件已刷新。')
    expect(
      await ui.page.locator(refreshSelector).evaluate((node) => document.activeElement === node),
    ).toBe(true)
    await ui.call('browser_press_key', { key: 'Escape' })
    await expect.poll(() => ui.page.locator('dialog.settings[open]').count()).toBe(0)
    const settingsTrigger = ui.page.getByRole('button', {
      name: locale === 'en' ? 'Settings' : '设置',
      exact: true,
    })
    expect(await settingsTrigger.evaluate((node) => document.activeElement === node)).toBe(true)
    await ui.screenshot(`theme-refresh-escape-${locale}`)
  } finally {
    await ui.close()
  }
})
