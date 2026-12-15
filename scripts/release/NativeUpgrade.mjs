import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import {
  createReadStream,
  existsSync,
  readFileSync,
  appendFileSync,
  mkdirSync,
  statSync,
  realpathSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
import { _electron as electron } from 'playwright'
import { verifyTeamSignature } from './MacSigning.mjs'
import { nativePair } from './NativePair.mjs'
import { alive, cleanupUpgrade, prepareUpgrade } from './NativeUpgradeLifecycle.mjs'
import { verifyInventory } from './ReleaseState.mjs'

assert.equal(process.platform, 'darwin')
assert.equal(process.arch, 'arm64')
const pair = nativePair(process.env)
const root = resolve('dist-electron')
const evidence = join(root, 'update-evidence')
mkdirSync(evidence, { recursive: true })
const directory = join(root, 'releases', `v${pair.target}`)
const record = JSON.parse(readFileSync(join(directory, 'release.json'), 'utf8'))
assert.equal(record.commit, process.env.GITHUB_SHA)
assert.equal(record.mode, 'update-test')
assert.equal(record.version, pair.target)
await verifyInventory(directory, record, record, true)
const zip = `RedenCut-${pair.target}-arm64.zip`
const profile = join(homedir(), 'Library/Application Support', pair.identity)
const launches = join(profile, 'launches.jsonl')
const cache = join(homedir(), 'Library/Caches')
const owned = [
  profile,
  join(cache, pair.updaterCacheDirName),
  join(cache, pair.identity),
  join(cache, `${pair.identity}.ShipIt`),
]
const history = () =>
  existsSync(launches)
    ? readFileSync(launches, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    : []
const run = (tool, ...args) => execFileSync(tool, args, { encoding: 'utf8', timeout: 60000 }).trim()
async function wait(label, probe, timeout = 120000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const result = probe()
    if (result) return result
    await delay(250)
  }
  throw new Error(`Timed out: ${label}`)
}
function verify(app, version) {
  const plist = join(app, 'Contents/Info.plist')
  assert.equal(run('plutil', '-extract', 'CFBundleIdentifier', 'raw', plist), pair.identity)
  assert.equal(run('plutil', '-extract', 'CFBundleShortVersionString', 'raw', plist), version)
  verifyTeamSignature(app, process.env.REDENCUT_TEAM)
  run('xcrun', 'stapler', 'validate', app)
}
// Observe only: activating the replacement here would mask a background relaunch.
function hasForegroundWindow(pid) {
  const result = run(
    'osascript',
    '-e',
    `tell application "System Events"
      if not (exists application process whose unix id is ${pid}) then return false
      tell first application process whose unix id is ${pid}
        if not frontmost or not visible then return false
        if (count of windows) is 0 then return false
        set focusedWindow to value of attribute "AXFocusedWindow"
        if focusedWindow is missing value then return false
        if subrole of focusedWindow is not "AXStandardWindow" then return false
        return not (value of attribute "AXMinimized" of focusedWindow)
      end tell
    end tell`,
  )
  return result === 'true'
}
function sheet(pid, button) {
  const answer = run(
    'osascript',
    '-e',
    `tell application "System Events"
    tell first application process whose unix id is ${pid}
      set frontmost to true
      repeat 150 times
        if exists sheet 1 of window 1 then exit repeat
        delay 0.1
      end repeat
      tell sheet 1 of window 1
        set choices to name of every button
        if choices does not contain "Don't Save" or choices does not contain "Cancel" then error "Unexpected sheet"
        ${button ? `click button "${button}"` : ''}
        return choices
      end tell
    end tell
  end tell`,
  )
  return answer
}
async function exercise(intent) {
  const trace = (event, detail) =>
    appendFileSync(
      join(evidence, `${intent}.jsonl`),
      JSON.stringify({ at: Date.now(), event, detail }) + '\n',
    )
  trace('candidate', {
    commit: record.commit,
    files: record.files,
    identity: pair.identity,
    team: process.env.REDENCUT_TEAM,
  })
  const requests = []
  const server = createServer((req, res) => {
    const path = new URL(req.url, pair.url).pathname
    const name = path === '/latest-mac.yml' ? 'test-mac.yml' : path === `/${zip}` ? zip : null
    if (!name || req.method !== 'GET') {
      res.writeHead(404).end()
      return
    }
    const file = join(directory, name)
    const size = statSync(file).size
    res.writeHead(200, {
      'Content-Length': size,
      'Content-Type': name === zip ? 'application/zip' : 'application/yaml',
    })
    res.on('finish', () => {
      requests.push(name)
      trace('served', { name, size })
    })
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res)
  })
  const install = join(root, `installed-${intent}`)
  const app = join(install, 'RedenCut.app')
  const executablePath = join(app, 'Contents/MacOS/RedenCut')
  let child
  prepareUpgrade(owned, install)
  try {
    run('ditto', join(root, 'update-previous/mac-arm64/RedenCut.app'), app)
    verify(app, pair.previous)
    server.listen(Number(new URL(pair.url).port), '127.0.0.1')
    await once(server, 'listening')
    const session = await electron.launch({
      executablePath,
      args: ['--lang=en-US'],
      timeout: 90000,
    })
    child = session.process()
    const pid = child.pid
    const page = await session.firstWindow()
    const first = await wait('old launch', () => history()[0])
    assert.equal(first.pid, pid)
    assert.equal(first.version, pair.previous)
    trace('old-running', first)
    const click = (name) => page.getByRole('button', { name, exact: true }).click()
    const shot = (name) => page.screenshot({ path: join(evidence, `${intent}-${name}.png`) })
    await click('Set up later')
    await click('Later')
    const changeLanguage = async (settings, locale, close) => {
      await click(settings)
      const dialog = page.getByRole('dialog')
      await dialog.locator('select').selectOption(locale)
      await dialog.getByRole('button', { name: close, exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
    }
    const checkMenu = async (locale, command, expected, action) => {
      const title = page.locator('#update-title')
      await title.waitFor({ state: 'hidden' })
      // Read the installed command from Accessibility, then invoke that same item.
      const label = run(
        'osascript',
        '-e',
        `tell application "System Events"
          tell first application process whose unix id is ${pid}
            set frontmost to true
            set entry to menu item "${command}" of menu 1 of menu bar item 2 of menu bar 1
            set actualLabel to name of entry
            click entry
            return actualLabel
          end tell
        end tell`,
      )
      assert.equal(label, command)
      trace('menu', { pid, locale, label })
      await page.getByRole('button', { name: action, exact: true }).waitFor()
      const feedback = await title.innerText()
      await shot(`manual-check-${locale}`)
      assert.equal(feedback, expected)
      trace('menu-feedback', { pid, locale, feedback })
    }
    if (intent === 'restart') {
      await changeLanguage('Settings', 'zh-CN', '关闭')
      await checkMenu('zh-CN', '检查更新…', `RedenCut ${pair.target} 已发布`, '立即更新')
      await click('稍后')
      await changeLanguage('设置', 'en', 'Close')
    }
    await checkMenu(
      'en',
      'Check for Updates…',
      `RedenCut ${pair.target} is available`,
      'Update Now',
    )
    await click('Update Now')
    await page.keyboard.press('b')
    const dirty = page.locator('[data-redencut-dirty="true"]')
    await dirty.waitFor()
    const ready = page.getByRole('button', { name: 'Restart to update', exact: true })
    await ready.waitFor({ timeout: 300000 })
    assert.ok(requests.includes(zip) && requests.includes('test-mac.yml'))
    assert.equal(history().length, 1)
    await shot('ready')
    const depart = async () => {
      if (intent === 'restart') return ready.click()
      run(
        'osascript',
        '-e',
        `tell application "System Events"
        tell first application process whose unix id is ${pid}
          set frontmost to true
          keystroke "q" using command down
        end tell
      end tell`,
      )
    }
    await depart()
    trace('dirty-prompt', sheet(pid))
    run('screencapture', '-x', join(evidence, `${intent}-dirty.png`))
    sheet(pid, 'Cancel')
    await dirty.waitFor()
    await ready.waitFor()
    assert.ok(alive(pid))
    assert.equal(history().length, 1)
    await shot('cancelled')
    trace('cancelled', pid)
    await depart()
    trace('accepted', sheet(pid, "Don't Save"))
    await wait('old process exit', () => !alive(pid))
    trace('old-exit', pid)
    await wait('bundle replacement', () => {
      try {
        return (
          run(
            'plutil',
            '-extract',
            'CFBundleShortVersionString',
            'raw',
            join(app, 'Contents/Info.plist'),
          ) === pair.target
        )
      } catch {
        return false
      }
    })
    verify(app, pair.target)
    trace('disk-version', pair.target)
    if (intent === 'quit') {
      const end = Date.now() + 15000
      do {
        assert.equal(history().length, 1, 'Ordinary quit relaunched')
        assert.ok(
          !run('ps', '-axo', 'command=')
            .split('\n')
            .some((line) => line.trim().startsWith(executablePath)),
        )
        await delay(300)
      } while (Date.now() < end)
      trace('stayed-closed', 15000)
      run('open', '-n', app)
      trace('manual-launch', pair.target)
    }
    const next = await wait('new process', () => history()[1])
    assert.equal(next.version, pair.target)
    assert.notEqual(next.pid, pid)
    assert.equal(realpathSync(next.executable), realpathSync(executablePath))
    assert.ok(alive(next.pid))
    assert.equal(history().length, 2)
    trace('new-running', next)
    if (intent === 'restart') {
      await wait('foreground editor after restart', () => hasForegroundWindow(next.pid), 30000)
      await delay(1000)
      assert.ok(hasForegroundWindow(next.pid), 'Restarted editor lost focus')
      run('screencapture', '-x', join(evidence, 'restart-foreground.png'))
      trace('foreground-window', next.pid)
    }
  } catch (error) {
    trace('failure', String(error))
    throw error
  } finally {
    try {
      await cleanupUpgrade({ server, child, history, executablePath, owned, install })
    } catch (error) {
      trace('cleanup-failure', String(error))
      throw error
    }
    trace('cleanup-complete', intent)
  }
}
await exercise('restart')
await exercise('quit')
