import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyProbe } from './windows/fixtures/RuntimeProbe.mjs'
import { evaluateGate } from './windows/fixtures/SetupGate.mjs'

const native = {
  os: 'amd64',
  helper: 'amd64',
  view: 'authoritative',
  exited: true,
  released: true,
}
const absent = { ...native, registration: null, msvcp: null, vcomp: null }
const file = { machine: 'amd64', ordinary: true, loadedFrom: 'system' }
const ready = {
  ...native,
  registration: { installed: true, version: [14, 10, 5, 0] },
  msvcp: { ...file, version: [14, 10, 3, 0] },
  vcomp: { ...file, version: [14, 9, 12, 0] },
}
const old = {
  ...native,
  safeUpgrade: true,
  registration: { installed: true, version: [14, 9, 0, 0] },
  msvcp: { ...file, version: [14, 9, 0, 0] },
  vcomp: { ...file, version: [14, 9, 0, 0] },
}
const signature = {
  microsoft: true,
  signingChain: true,
  timestampChain: true,
  revocation: 'good',
}
const receipt = {
  directHttps: true,
  size: true,
  digest: true,
  packageIdentity: true,
  terms: true,
  signatures: [signature],
}
const success = {
  operation: 'fresh',
  initial: absent,
  silent: false,
  desktop: true,
  response: 'download-and-open',
  transfer: 'complete',
  receipt,
  beforeLaunch: absent,
  controllerReleased: true,
  installOnly: true,
  lockedIdentity: true,
  result: 0,
  terminated: true,
  after: ready,
}

test('distinguish confirmed absence, evidenced upgrade and uncertain native observations', () => {
  assert.equal(classifyProbe(absent), 'install')
  assert.equal(classifyProbe(old), 'upgrade')
  for (const probe of [
    { ...old, safeUpgrade: undefined },
    { ...ready, os: 'arm64' },
    { ...ready, helper: 'x86' },
    { ...ready, view: 'redirected' },
    { ...ready, view: 'conflicting' },
    { ...absent, registration: undefined },
    { ...ready, registration: { ...ready.registration, installed: '1' } },
    { ...ready, registration: old.registration },
  ]) {
    assert.equal(classifyProbe(probe), 'guidance')
    assert.deepEqual(evaluateGate({ ...success, initial: probe }), {
      code: 5101,
      events: ['probe'],
    })
  }
  for (const key of ['msvcp', 'vcomp']) {
    for (const change of [
      { machine: 'x86' },
      { ordinary: false },
      { loadedFrom: 'wheel' },
      { loadedFrom: null },
      { version: old[key].version },
    ]) {
      assert.equal(classifyProbe({ ...ready, [key]: { ...ready[key], ...change } }), 'guidance')
    }
    assert.equal(classifyProbe({ ...ready, [key]: null }), 'guidance')
  }
})

test('compare each tuple numerically and reject malformed fields even after a larger minor', () => {
  for (const key of ['registration', 'msvcp', 'vcomp']) {
    for (const version of [undefined, [14, 11], [14, 11, 0, '0'], [14, 11, -1, 0], [15, 0, 0, 0]]) {
      assert.equal(classifyProbe({ ...ready, [key]: { ...ready[key], version } }), 'guidance')
    }
  }
  // Synthetic acquisition release 14.12; it is deliberately absent from the detector.
  for (const minor of [10, 11, 12, 13]) {
    const initial = globalThis.structuredClone(ready)
    initial.registration.version[1] = minor
    assert.deepEqual(evaluateGate({ ...success, initial }), { code: 0, events: ['probe'] })
  }
})

test('silent and desktop-less entry independently prevent prompting and acquisition', () => {
  for (const mode of [{ silent: true }, { desktop: false }, { desktop: undefined }]) {
    for (const [initial, code] of [
      [ready, 0],
      [absent, 5101],
      [old, 5101],
      [null, 5102],
    ]) {
      assert.deepEqual(evaluateGate({ ...success, ...mode, initial }), { code, events: ['probe'] })
    }
  }
  assert.deepEqual(evaluateGate({ operation: 'uninstall' }), { code: 0, events: [] })
})

test('default, Escape, close and decline all stop before acquisition', () => {
  for (const response of [undefined, 'escape', 'close', 'decline']) {
    assert.deepEqual(evaluateGate({ ...success, response }), {
      code: 1602,
      events: ['probe', 'prompt-default-cancel'],
    })
  }
})

test('fail closed on incomplete identity or trust, including a bad secondary signature', () => {
  const invalid = Object.keys(receipt).map((key) => ({ ...receipt, [key]: undefined }))
  invalid.push({ ...receipt, signatures: [] })
  for (const failure of [
    { microsoft: false },
    { signingChain: false },
    { timestampChain: false },
    { revocation: 'unknown' },
    { revocation: 'revoked' },
  ]) {
    invalid.push({ ...receipt, signatures: [signature, { ...signature, ...failure }] })
  }
  for (const bad of invalid) {
    const { code, events } = evaluateGate({ ...success, receipt: bad })
    assert.equal(code, 5104)
    assert.deepEqual(events.slice(2), ['progress', 'verify', 'cleanup'])
  }
})

test('repeat classification after verification and release probe handles before servicing', () => {
  for (const [beforeLaunch, code] of [
    [ready, 0],
    [old, 5101],
    [{ ...absent, exited: false }, 5102],
    [{ ...absent, released: false }, 5102],
  ]) {
    const outcome = evaluateGate({ ...success, beforeLaunch })
    assert.equal(outcome.code, code)
    assert.deepEqual(outcome.events.slice(2), ['progress', 'verify', 'recheck', 'cleanup'])
  }
  for (const initial of [absent, old]) {
    const outcome = evaluateGate({ ...success, initial, beforeLaunch: initial })
    assert.equal(outcome.code, 0)
    assert.deepEqual(outcome.events.slice(4), [
      'recheck',
      'launch',
      'exited',
      'postcheck',
      'cleanup',
    ])
  }
})

for (const operation of ['fresh', 'upgrade', 'reinstall']) {
  test(`${operation}: stop before launch on refusal, transfer, probe or identity failure`, () => {
    for (const [change, expected] of [
      [{ initial: null }, 5102],
      [{ response: 'decline' }, 1602],
      [{ transfer: 'cancel' }, 1602],
      [{ verifyCancelled: true }, 1602],
      [{ transfer: 'offline' }, 5103],
      [{ transfer: 'timeout' }, 5103],
      [{ transfer: 'truncated' }, 5103],
      [{ transfer: 'redirect' }, 5104],
      [{ transfer: 'oversize' }, 5104],
      [{ receipt: null }, 5104],
      [{ controllerReleased: false }, 5102],
      [{ installOnly: false }, 5101],
      [{ lockedIdentity: false }, 5104],
    ]) {
      const { code, events } = evaluateGate({ ...success, operation, ...change })
      assert.equal(code, expected)
      assert.ok(!events.includes('launch'))
      assert.equal(events.includes('cleanup'), events.includes('progress'))
    }
  })

  test(`${operation}: respect exit status, fresh postcheck and servicing ownership`, () => {
    for (const [result, after, expected] of [
      ['launch-error', ready, 5102],
      ['denied', ready, 1602],
      [1602, ready, 1602],
      [3010, ready, 3010],
      [1641, ready, 5106],
      [1618, ready, 5105],
      [undefined, ready, 5105],
      [0, absent, 5105],
      ['verified-benign-race', absent, 5105],
      ['verified-benign-race', ready, 0],
    ]) {
      const { code, events } = evaluateGate({ ...success, operation, result, after })
      assert.equal(code, expected)
      assert.equal(events.at(-1), 'cleanup')
      assert.equal(events.includes('postcheck'), result === 0 || result === 'verified-benign-race')
    }
    const active = evaluateGate({ ...success, operation, terminated: false })
    assert.equal(active.code, 5105)
    assert.deepEqual(active.events.slice(5), ['launch', 'wait-for-exit'])
  })
}
