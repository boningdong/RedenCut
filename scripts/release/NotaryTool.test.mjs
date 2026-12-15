import assert from 'node:assert/strict'
import test from 'node:test'
import { submitAndWait } from './NotaryTool.mjs'

const id = 'a1234567-0123-4567-89ab-0123456789ab'
const ok = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: '' })
const submitted = ok({ id, message: 'Successfully uploaded file' })
const accepted = ok({ id, status: 'Accepted' })
const network = (code) => ({
  status: 1,
  stdout: '',
  stderr: `Error Domain=NSURLErrorDomain Code=${code} private-diagnostic`,
})

function scenario(t) {
  const calls = []
  const delays = []
  const log = t.mock.method(console, 'log', () => {})
  t.after(() => {
    for (const { arguments: args } of log.mock.calls)
      assert.doesNotMatch(args.join(' '), /private-/)
  })
  return {
    calls,
    delays,
    execute: (...responses) =>
      submitAndWait('private-file', 'private-keychain', {
        run(command, args, options) {
          assert.equal(command, 'xcrun')
          assert.equal(options.stdio, 'pipe')
          assert.equal(args[0], 'notarytool')
          assert.deepEqual(args.slice(-6), [
            '--keychain',
            'private-keychain',
            '--keychain-profile',
            'redencut',
            '--output-format',
            'json',
          ])
          calls.push(args.slice(1, -6))
          const response = responses.shift()
          if (response instanceof Error) throw response
          return response
        },
        sleep: async (ms) => delays.push(ms),
      }),
  }
}

test('retry upload before ID, then resume only the same wait on interrupted connections', async (t) => {
  const { execute, calls, delays } = scenario(t)
  await execute(network(-1009), submitted, network(-1005), network(-1009), accepted)
  assert.deepEqual(calls, [
    ['submit', 'private-file', '--no-wait'],
    ['submit', 'private-file', '--no-wait'],
    ['wait', id],
    ['wait', id],
    ['wait', id],
  ])
  assert.deepEqual(delays, [5000, 5000, 15000])
})

test('a valid ID returned with a network failure prevents another upload', async (t) => {
  const { execute, calls } = scenario(t)
  await execute({ ...network(-1005), stdout: submitted.stdout }, accepted)
  assert.deepEqual(calls, [
    ['submit', 'private-file', '--no-wait'],
    ['wait', id],
  ])
})

test('each phase exhausts its own network budget without exposing raw diagnostics', async (t) => {
  const { execute, calls, delays } = scenario(t)
  for (const prefix of [[], [submitted]]) {
    const phase = prefix.length ? 'wait' : 'submit'
    await assert.rejects(execute(...prefix, ...Array(3).fill(network(-1005))), {
      message: `Notarytool ${phase} failed`,
    })
  }
  assert.equal(calls.length, 7)
  assert.deepEqual(delays, [5000, 15000, 5000, 15000])
})

test('stop immediately on invalid results, rejection, authentication or other tool failures', async (t) => {
  const { execute, delays, calls } = scenario(t)
  for (const responses of [
    [ok({ id: 'private-invalid' })],
    [{ ...network(-1005), stdout: 'private-invalid-json' }],
    [ok({ id, status: 'Invalid' })],
    [network(-1200)],
    [{ ...network(-1005), stderr: 'HTTP 401 private-auth NSURLErrorDomain Code=-1005' }],
    [{ error: new Error('private-spawn'), status: null }],
    [new Error('private-keychain')],
    [submitted, ok({ id, status: 'Invalid' })],
    [submitted, ok({ id, status: 'Rejected' })],
    [submitted, ok({ id, status: 'In Progress' })],
    [submitted, ok({ id: id.replace('a', 'b'), status: 'Accepted' })],
    [submitted, { ...network(-1009), stdout: ok({ id, status: 'Invalid' }).stdout }],
    [submitted, { ...accepted, stdout: '' }],
  ]) {
    const before = calls.length
    await assert.rejects(execute(...responses), (error) => {
      assert.doesNotMatch(error.stack, /private-/)
      return true
    })
    assert.equal(calls.length - before, responses.length)
  }
  assert.deepEqual(delays, [])
})
