import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

export function alive(pid) {
  assert.ok(Number.isSafeInteger(pid) && pid > 1 && pid !== process.pid, 'Invalid upgrade PID')
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error.code === 'ESRCH') return false
    throw error
  }
}

// Claim the install directory before entering the cleanup scope. Never remove preexisting state.
export function prepareUpgrade(owned, install) {
  for (const path of owned)
    assert.ok(
      !lstatSync(path, { throwIfNoEntry: false }),
      `Expected fresh native test state: ${path}`,
    )
  mkdirSync(install)
}

export async function cleanupUpgrade({ server, child, history, executablePath, owned, install }) {
  if (server.listening) {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  }
  // Playwright disposes its dispatcher on exit. Only the retained ChildProcess is safe here.
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(15000) })
    child.kill('SIGKILL')
    await exited
  }
  for (const { pid, executable } of history()) {
    if (pid === child?.pid || executable !== executablePath || !alive(pid)) continue
    // Squirrel's replacement is not our child. Check the live executable, not just a recorded PID.
    try {
      const owner = execFileSync(
        '/usr/sbin/lsof',
        ['-nP', '-a', '-p', String(pid), '-d', 'txt', '-t', executablePath],
        { encoding: 'utf8', timeout: 15000 },
      )
      assert.equal(owner.trim(), String(pid))
      process.kill(pid, 'SIGKILL')
    } catch (error) {
      if (alive(pid)) throw error
      continue
    }
    const deadline = Date.now() + 15000
    while (alive(pid)) {
      if (Date.now() >= deadline) throw new Error(`Timed out stopping replacement ${pid}`)
      await delay(100)
    }
  }
  for (const path of [...owned, install]) rmSync(path, { recursive: true, force: true })
}
