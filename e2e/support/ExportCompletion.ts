import { expect } from 'vitest'
import type { McpTestSession } from './McpTestSession'

export async function verifyAndCloseExport(ui: McpTestSession, name: string) {
  const dialog = ui.page.getByRole('dialog', { name: 'Export Audio', exact: true })
  // The decorative checkmark is hidden from assistive technology but present in DOM text.
  const complete = dialog.getByRole('status').filter({ hasText: /^\s*✓?\s*Export complete\s*$/ })
  await expect.poll(() => complete.isVisible(), { timeout: 30_000 }).toBe(true)
  await ui.screenshot(`export-${name}`)
  await ui.call('browser_click', { target: 'dialog footer button:text-is("Close")' })
  await dialog.waitFor({ state: 'hidden' })
}
