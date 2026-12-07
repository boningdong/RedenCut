import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { EofOnlyTransport } from './fixtures/EofOnlyTransport.mjs'

test(
  'Docker MCP sends fixed external files through the Theme pane and resets each generation',
  { timeout: 180_000 },
  async (context) => {
    const transport = new EofOnlyTransport(
      'sh',
      [resolve('harness/container/docker-harness.sh'), 'mcp', 'base', '--theme-drop'],
      { ...process.env, REDENCUT_CONTAINER_NAME: `redencut-theme-drop-${randomUUID()}` },
    )
    const client = new Client({ name: 'redencut-theme-drop-check', version: '1.0.0' })
    const call = (name, args = {}) =>
      client.callTool({ name, arguments: args }, undefined, { timeout: 60_000 })
    const checked = async (name, args) => {
      const result = await call(name, args)
      assert.ok(!result.isError, JSON.stringify(result.content))
      return result
    }

    try {
      await client.connect(transport)
      const catalog = await client.listTools()
      assert.ok(catalog.tools.some(({ name }) => name === 'redencut_theme_drag'))
      const started = (await checked('redencut_start')).structuredContent
      let identity = { runId: started.runId, generation: started.generation }
      context.diagnostic(`Docker evidence: .harness-runs/container/${identity.runId}`)
      const snapshot = async () =>
        JSON.stringify((await checked('browser_snapshot', identity)).content)
      const click = (target) => checked('browser_click', { ...identity, target })
      const action = (action) => checked('redencut_theme_drag', { ...identity, action })
      const screenshot = () => checked('browser_take_screenshot', { ...identity, type: 'png' })
      const begin = { kind: 'begin', fixture: 'mixed', point: { x: 640, y: 300 } }
      const outside = { x: 140, y: 300 }
      const heading = { x: 640, y: 91 }

      const noSnapshot = await call('redencut_theme_drag', { ...identity, action: begin })
      assert.match(JSON.stringify(noSnapshot.content), /SNAPSHOT_REQUIRED/)
      await snapshot()
      const arbitrary = await call('redencut_theme_drag', {
        ...identity,
        action: { ...begin, fixture: '/etc/passwd' },
      })
      assert.ok(arbitrary.isError)
      await click('button:text-is("Set up later")')
      await click('button[aria-label="Settings"]')
      await click('button[data-value="theme"]')
      assert.match(await snapshot(), /button.*Dark.*pressed/)

      await action(begin)
      assert.match(await snapshot(), /Drop theme files to install/)
      await screenshot()
      await action({ kind: 'move', point: outside })
      assert.doesNotMatch(await snapshot(), /Drop theme files to install/)
      await action({ kind: 'move', point: heading })
      assert.match(await snapshot(), /Drop theme files to install/)
      await screenshot()
      await action({ kind: 'release', point: heading })
      let installed = await snapshot()
      for (
        let attempt = 0;
        attempt < 20 && !installed.includes('Community Drop Sandstone');
        attempt++
      ) {
        await delay(50)
        installed = await snapshot()
      }
      assert.match(installed, /Community Drop Sandstone/)
      assert.match(installed, /theme-drop-invalid\.theme\.json: Unsupported theme version/)
      assert.match(installed, /button.*Dark.*pressed/)
      assert.doesNotMatch(installed, /Drop theme files to install/)
      await click('button:text-is("Theme file details")')
      await screenshot()
      const file = await readFile(
        resolve(
          '.harness-runs/container',
          identity.runId,
          'user-data/themes/community-drop-sandstone.theme.json',
        ),
        'utf8',
      )
      assert.equal(JSON.parse(file).id, 'community-drop-sandstone')

      const canceled = { ...begin, fixture: 'compatibility' }
      await action(canceled)
      await action({ kind: 'cancel' })
      assert.doesNotMatch(await snapshot(), /Drop theme files to install|Community Draft Fjord/)
      await click('button[data-value="general"]')
      await action(canceled)
      await action({ kind: 'release', point: canceled.point })
      await click('button[data-value="theme"]')
      assert.doesNotMatch(await snapshot(), /Community Draft Fjord/)

      await action(canceled)
      const restarted = (await checked('redencut_restart', identity)).structuredContent
      const stale = await call('redencut_theme_drag', { ...identity, action: canceled })
      assert.match(JSON.stringify(stale.content), /STALE_GENERATION/)
      identity = { runId: started.runId, generation: restarted.generation }
      await snapshot()
      const noActive = await call('redencut_theme_drag', {
        ...identity,
        action: { kind: 'cancel' },
      })
      assert.match(JSON.stringify(noActive.content), /NO_ACTIVE_THEME_DRAG/)
      await click('button[aria-label="Settings"]')
      await click('button[data-value="theme"]')
      const resumed = await snapshot()
      assert.match(resumed, /Community Drop Sandstone/)
      assert.match(resumed, /button.*Dark.*pressed/)
      await checked('redencut_stop', identity)
    } catch (error) {
      context.diagnostic(transport.stderr)
      throw error
    } finally {
      await client.close()
    }
  },
)
