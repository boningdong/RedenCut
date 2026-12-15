import assert from 'node:assert/strict'
import test from 'node:test'
import { developerIdentity, localOptions } from './LocalUpdate.mjs'
import { signLocalUpdate, signingIdentity } from './MacSigning.mjs'
import { localPair, nativePair } from './NativePair.mjs'

test('local update serves by default and refuses release environments or extra options', () => {
  assert.deepEqual(localOptions([], {}), { buildOnly: false })
  assert.deepEqual(localOptions(['--build-only'], {}), { buildOnly: true })
  for (const args of [['--publish'], ['--build-only', '--server']])
    assert.throws(() => localOptions(args, {}), /Usage/)
  for (const key of ['CI', 'GITHUB_ACTIONS', 'REDENCUT_RELEASE_MODE', 'CSC_KEYCHAIN', 'CSC_LINK'])
    assert.throws(() => localOptions(['--build-only'], { [key]: 'set' }), /local shell/)
  assert.throws(() => signingIdentity({ REDENCUT_RELEASE_MODE: 'local' }), /Developer ID/)
})

test('login identity selection excludes other certificate types and fails on ambiguity', () => {
  const id = 'A'.repeat(40)
  const developer = `  1) ${id} "Developer ID Application: Example (TESTTEAM01)"`
  const other = `  2) ${'B'.repeat(40)} "Apple Development: Example (TESTTEAM02)"`
  assert.deepEqual(developerIdentity(`${developer}\n${other}\n  2 valid identities found`), {
    id,
    team: 'TESTTEAM01',
  })
  assert.throws(() => developerIdentity(other), /exactly one/)
  assert.throws(() => developerIdentity(`${developer}\n${developer}`), /exactly one/)
})

test('local pairs isolate profile and cache while retaining the native update protocol', async () => {
  const hosted = nativePair({
    REDENCUT_RELEASE_MODE: 'update-test',
    GITHUB_RUN_ID: '42',
    GITHUB_RUN_ATTEMPT: '1',
  })
  const first = localPair()
  const second = localPair()
  assert.match(first.identity, /^dev\.redencut\.app\.test\.[a-z0-9]+$/)
  assert.notEqual(first.identity, second.identity)
  assert.notEqual(first.updaterCacheDirName, second.updaterCacheDirName)
  assert.equal(first.updaterCacheDirName, `${first.identity}-updater`)
  for (const field of ['mode', 'previous', 'target', 'url'])
    assert.equal(first[field], hosted[field])
  for (const config of [hosted, { ...first, mode: 'release' }])
    await assert.rejects(signLocalUpdate({}, '', '', config), /isolated local/)
})
