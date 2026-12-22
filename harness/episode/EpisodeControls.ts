import type { McpTestSession } from '../../e2e/support/McpTestSession'

// Use the visible button center to avoid serializing the entire transcript for each MCP click.
export async function click(ui: McpTestSession, selector: string) {
  const button = ui.page.locator(selector)
  await button.waitFor({ state: 'visible', timeout: 15000 })
  const box = await button.boundingBox()
  if (!box || !(await button.isEnabled())) throw new Error(`Unavailable: ${selector}`)
  await ui.call('browser_mouse_click_xy', { x: box.x + box.width / 2, y: box.y + box.height / 2 })
}

export async function zoom(ui: McpTestSession, direction: 'in' | 'out') {
  for (let i = 0; i < 9; i++) {
    const before = await ui.page.locator('.zoom-level').textContent()
    await click(ui, `button[aria-label="Zoom ${direction}"]`)
    await ui.page.waitForFunction(
      (previous) => document.querySelector('.zoom-level')?.textContent !== previous,
      before,
    )
  }
}
