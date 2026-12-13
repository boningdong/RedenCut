import { test } from 'node:test'
import assert from 'node:assert/strict'
import { signingIdentity } from './MacSigning.mjs'
import { nativePair } from './NativePair.mjs'
import { updateNames } from './ReleaseState.mjs'

test('protected modes fail closed without any part of the imported signing identity', () => {
  assert.equal(signingIdentity({}), null)
  assert.equal(signingIdentity({ REDENCUT_RELEASE_MODE: 'standard' }), null)
  const imported = {
    CSC_KEYCHAIN: '/fixture/signing.keychain-db',
    REDENCUT_SIGNING_ID: 'A'.repeat(40),
    REDENCUT_TEAM: 'ABC1234567',
  }
  for (const mode of ['signed', 'release', 'update-test']) {
    const env = { ...imported, REDENCUT_RELEASE_MODE: mode }
    assert.equal(signingIdentity(env).mode, mode)
    for (const key of Object.keys(imported))
      assert.throws(() => signingIdentity({ ...env, [key]: '' }), /Developer ID/)
  }
  assert.throws(() => signingIdentity({ ...imported, REDENCUT_RELEASE_MODE: 'other' }))
})

test('only the tagged stable channel creates the public manifest', () => {
  const state = { filename: 'RedenCut-1.0.0-arm64.dmg', prerelease: false }
  assert.deepEqual(updateNames(state, 'release'), ['RedenCut-1.0.0-arm64.zip', 'latest-mac.yml'])
  assert.deepEqual(updateNames(state, 'standard'), [])
  for (const mode of ['signed', 'update-test'])
    assert.equal(updateNames(state, mode)[1], 'test-mac.yml')
  assert.equal(updateNames({ ...state, prerelease: true }, 'release')[1], 'prerelease-mac.yml')
})

test('native test profile and cache are scoped to one Actions run attempt', () => {
  const env = { REDENCUT_RELEASE_MODE: 'update-test', GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '1' }
  const first = nativePair(env)
  const retry = nativePair({ ...env, GITHUB_RUN_ATTEMPT: '2' })
  assert.notEqual(first.identity, retry.identity)
  assert.notEqual(first.updaterCacheDirName, retry.updaterCacheDirName)
  assert.equal(new URL(first.url).hostname, '127.0.0.1')
  assert.throws(() => nativePair({ ...env, GITHUB_RUN_ID: '../other' }))
  assert.throws(() => nativePair({ ...env, REDENCUT_RELEASE_MODE: 'release' }))
})
