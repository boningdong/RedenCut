import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { alive, cleanupUpgrade, prepareUpgrade } from './NativeUpgradeLifecycle.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'upgrade-lifecycle-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const owned = [join(root, 'profile'), join(root, 'cache')]
  const install = join(root, 'installed')
  return { owned, install, server: createServer(), history: () => [] }
}

test('preexisting profile and install directories are never claimed for cleanup', (t) => {
  const { owned, install } = fixture(t)
  mkdirSync(owned[0])
  assert.throws(() => prepareUpgrade(owned, install), /Expected fresh/)
  assert.ok(!existsSync(install))
  mkdirSync(install)
  assert.throws(() => prepareUpgrade([], install), { code: 'EEXIST' })
  assert.ok(existsSync(owned[0]) && existsSync(install))
})

test('early failure stops the retained live child and never signals it again', async (t) => {
  const run = fixture(t)
  prepareUpgrade(run.owned, run.install)
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill()
  })
  await once(child, 'spawn')
  const kill = t.mock.method(child, 'kill')
  await cleanupUpgrade({ ...run, child })
  assert.equal(child.signalCode, 'SIGKILL')
  await cleanupUpgrade({ ...run, child })
  assert.equal(kill.mock.callCount(), 1)
})

test(
  'a stale history PID cannot authorize stopping a different executable',
  {
    skip: process.platform !== 'darwin',
  },
  async (t) => {
    const run = fixture(t)
    prepareUpgrade(run.owned, run.install)
    const other = spawn('/bin/sleep', ['30'])
    t.after(() => other.kill())
    await once(other, 'spawn')
    const executablePath = '/usr/bin/true'
    await assert.rejects(
      cleanupUpgrade({
        ...run,
        executablePath,
        history: () => [{ pid: other.pid, executable: executablePath }],
      }),
      /lsof/,
    )
    assert.ok(alive(other.pid))
    assert.ok(existsSync(run.install))
  },
)

test(
  'disposed Playwright launch releases the profile, replacement and feed for a second pass',
  { skip: process.platform !== 'darwin', timeout: 60000 },
  async (t) => {
    const { _electron } = await import('playwright')
    const { owned, install, server } = fixture(t)
    let port = 0
    for (const intent of ['restart', 'quit']) {
      prepareUpgrade(owned, install)
      const entry = join(install, 'main.cjs')
      writeFileSync(entry, `require('electron').app.whenReady().then(() => {})`)
      mkdirSync(owned[1])
      server.listen(port, '127.0.0.1')
      await once(server, 'listening')
      port = server.address().port
      let child
      let replacement
      const executablePath = '/bin/sleep'
      const launches = []
      try {
        const session = await _electron.launch({
          args: [`--user-data-dir=${owned[0]}`, entry],
          timeout: 15000,
        })
        child = session.process()
        const exited = once(child, 'exit', { signal: AbortSignal.timeout(15000) })
        await session.close()
        await exited
        assert.equal(child.exitCode, 0)
        t.mock.method(child, 'kill', () => assert.fail('Exited child must not be signalled'))
        launches.push({ pid: child.pid, executable: executablePath })
        if (intent === 'restart') {
          replacement = spawn(executablePath, ['30'])
          await once(replacement, 'spawn')
          launches.push({ pid: replacement.pid, executable: executablePath })
        }
      } finally {
        await cleanupUpgrade({
          server,
          child,
          history: () => launches,
          executablePath,
          owned,
          install,
        })
      }
      if (replacement) assert.equal(alive(replacement.pid), false)
      assert.equal(server.listening, false)
      for (const path of [...owned, install]) assert.equal(existsSync(path), false)
    }
  },
)
