import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

import configuration from '../../electron-builder.config.cjs'
import { createBundleConfig, parseArguments } from '../PackageMac.mjs'
import { prepareApplicationBuild } from './PrepareApplicationBuild.mjs'
import { nativePair } from './NativePair.mjs'

test('electron-builder normalizes both upgrade bundles without contaminating the next build', () => {
  // Exercise the normalizer resolved by the installed builder, even if npm nests it.
  const builderRequire = createRequire(import.meta.resolve('electron-builder'))
  const { doMergeConfigs } = builderRequire('app-builder-lib/out/util/config/config.js')
  const original = structuredClone(configuration)
  const pair = nativePair({
    REDENCUT_RELEASE_MODE: 'update-test',
    GITHUB_RUN_ID: '42',
    GITHUB_RUN_ATTEMPT: '1',
  })
  const identity = { team: 'TESTTEAM01' }
  const audioDrop = '/fixture/AudioDrop.node'
  for (const [previous, version, output] of [
    [true, '0.0.1', 'dist-electron/update-previous'],
    [false, '0.0.2', 'dist-electron/package'],
  ]) {
    const config = createBundleConfig({ pair, previous, identity, audioDrop })
    const merged = doMergeConfigs([config])
    assert.deepEqual(merged.files, [{ filter: original.files }])
    assert.equal(merged.appId, pair.identity)
    assert.equal(merged.directories.output, output)
    assert.equal(merged.extraMetadata.version, version)
    assert.equal(merged.mac.bundleVersion, version)
    assert.equal(merged.mac.bundleShortVersion, version)
    assert.equal(merged.mac.identity, identity.team)
    assert.equal(merged.forceCodeSigning, true)
    assert.deepEqual(merged.mac.extraResources, [
      ...original.mac.extraResources,
      { from: audioDrop, to: 'native/AudioDrop.node' },
    ])
    config.mac.extraResources[0].from = 'modified'
    config.mac.extendInfo.CFBundleDocumentTypes[0].LSItemContentTypes.pop()
  }
  assert.deepEqual(configuration, original)
})

test('mac packaging accepts a shared model source and directory target', () => {
  assert.deepEqual(parseArguments(['--models-path', '/shared/models', '--dir']), {
    directory: true,
    modelsPath: '/shared/models',
  })
  assert.deepEqual(parseArguments([]), { directory: false })
})

test('prebuilt packaging verifies the record and never runs the application compiler', async () => {
  const verified = []
  await prepareApplicationBuild({
    root: '/checkout',
    buildRecord: '/record.json',
    verify: async (options) => verified.push(options),
    run: () => assert.fail('Prebuilt packaging must not compile'),
  })
  assert.deepEqual(verified, [{ root: '/checkout', recordPath: '/record.json' }])
  await assert.rejects(
    prepareApplicationBuild({
      buildRecord: '/bad',
      verify: async () => {
        throw new Error('invalid record')
      },
      run: () => assert.fail('Must not compile invalid build'),
    }),
    /invalid record/,
  )
})

test('local packaging still builds by default', async () => {
  const calls = []
  await prepareApplicationBuild({
    root: '/checkout',
    run: (...args) => calls.push(args),
    verify: () => assert.fail('No supplied record'),
  })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0][1], [
    '/checkout/node_modules/electron-vite/bin/electron-vite.js',
    'build',
  ])
  assert.deepEqual(parseArguments(['--build-record', '/record.json']), {
    directory: false,
    buildRecord: '/record.json',
  })
})

test('mac packaging rejects missing model paths and unknown flags', () => {
  for (const args of [['--models-path'], ['--models-path', '--dir'], ['--models-root', '/old']])
    assert.throws(() => parseArguments(args), /Usage/)
})
