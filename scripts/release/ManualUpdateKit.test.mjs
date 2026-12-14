import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { archiveManualKit, stageManualKit } from './ManualUpdateKit.mjs'
import { nativePair } from './NativePair.mjs'
import { checksums, inventory, updateManifest } from './ReleaseState.mjs'

const env = {
  REDENCUT_RELEASE_MODE: 'update-test',
  GITHUB_RUN_ID: '42',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_SHA: 'a'.repeat(40),
}
const installer = 'RedenCut-0.0.1-arm64.dmg'
const zip = 'RedenCut-0.0.2-arm64.zip'
const launcher = 'Start Update Server.command'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'manual kit '))
  t.after(() => rm(root, { recursive: true, force: true }))
  const previous = join(root, 'update-previous')
  const release = join(root, 'releases', 'v0.0.2')
  await mkdir(previous)
  await mkdir(release, { recursive: true })
  await writeFile(join(previous, installer), 'previous installer')
  const record = {
    mode: 'update-test',
    version: '0.0.2',
    commit: env.GITHUB_SHA,
    filename: 'RedenCut-0.0.2-arm64.dmg',
  }
  await writeFile(join(release, record.filename), 'target installer')
  await writeFile(join(release, zip), Buffer.from([0, 123, 255, 42]))
  await writeFile(
    join(release, 'test-mac.yml'),
    await updateManifest(join(release, zip), record.version),
  )
  record.files = await inventory(release, record, record.mode)
  await writeFile(join(release, 'release.json'), JSON.stringify(record))
  await writeFile(join(release, 'SHA256SUMS.txt'), checksums(record.files))
  await writeFile(join(release, 'release-notes.md'), 'notes')
  return { root, release, kit: join(root, 'manual-update-test') }
}

test('manual kit requires update-test and a matching verified target', async (t) => {
  const { root, release, kit } = await fixture(t)
  for (const mode of ['standard', 'signed', 'release'])
    await assert.rejects(
      stageManualKit(root, kit, { ...env, REDENCUT_RELEASE_MODE: mode }),
      /update-test/,
    )
  await assert.rejects(
    stageManualKit(root, kit, { ...env, GITHUB_SHA: 'b'.repeat(40) }),
    assert.AssertionError,
  )
  await writeFile(join(release, zip), 'different bytes')
  await assert.rejects(stageManualKit(root, kit, env), /manifest/)
})

test(
  'manual kit serves only the two updater routes from a portable executable launcher',
  { timeout: 30000 },
  async (t) => {
    const { root, release, kit } = await fixture(t)
    if (process.platform === 'darwin') {
      const archive = await archiveManualKit(root, env)
      execFileSync('ditto', ['-x', '-k', archive, root])
    } else {
      await stageManualKit(root, kit, env)
    }
    assert.deepEqual(
      (await readdir(kit)).sort(),
      [installer, launcher, 'updates', 'README.md'].sort(),
    )
    assert.equal(await readFile(join(kit, installer), 'utf8'), 'previous installer')
    assert.deepEqual((await readdir(join(kit, 'updates'))).sort(), [zip, 'test-mac.yml'].sort())
    const command = join(kit, launcher)
    assert.equal((await stat(command)).mode & 0o777, 0o755)
    const server = spawn(command, [], { cwd: root })
    const exit = once(server, 'exit')
    try {
      const { url } = nativePair(env)
      const [message] = await Promise.race([once(server.stdout, 'data'), exit])
      assert.ok(String(message).includes(`Serving ${url}`), `Server did not start: ${message}`)
      for (const [route, file] of [
        ['latest-mac.yml?noCache=123', 'test-mac.yml'],
        [zip, zip],
      ]) {
        const response = await fetch(url + route)
        assert.equal(response.status, 200)
        const expected = await readFile(join(release, file))
        assert.equal(Number(response.headers.get('content-length')), expected.length)
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected)
      }
      for (const route of [
        '',
        'README.md',
        installer,
        'test-mac.yml',
        `updates/${zip}`,
        '%2e%2e%2fREADME.md',
      ])
        assert.equal((await fetch(url + route)).status, 404)
    } finally {
      if (server.exitCode === null && server.signalCode === null) server.kill()
      await exit
    }
  },
)
