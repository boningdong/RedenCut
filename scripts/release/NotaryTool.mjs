import { spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const backoff = [5000, 15000]

function parseResult(stdout, phase) {
  let result
  try {
    result = JSON.parse(stdout)
  } catch {
    throw new Error(`Invalid notarytool ${phase} JSON`)
  }
  if (typeof result?.id !== 'string' || !uuid.test(result.id))
    throw new Error(`Invalid notarytool ${phase} submission ID`)
  return result
}

export async function submitAndWait(file, keychain, { run = spawnSync, sleep = delay } = {}) {
  const options = [
    '--keychain',
    keychain,
    '--keychain-profile',
    'redencut',
    '--output-format',
    'json',
  ]

  async function request(phase, ...args) {
    for (let attempt = 0; ; attempt++) {
      // Keep command lines, keychain paths and Apple diagnostics out of CI logs.
      let response
      try {
        response = run('xcrun', ['notarytool', phase, ...args, ...options], {
          encoding: 'utf8',
          stdio: 'pipe',
        })
      } catch {
        throw new Error(`Unable to run notarytool ${phase}`)
      }
      const { status, error, stdout, stderr } = response
      if (error || !Number.isInteger(status)) throw new Error(`Unable to run notarytool ${phase}`)
      const result = stdout.trim() ? parseResult(stdout, phase) : null
      if (phase === 'submit' && result && 'status' in result)
        throw new Error('Unexpected notarytool submit status')
      if (status === 0) {
        if (!result) throw new Error(`Missing notarytool ${phase} result`)
        return result
      }
      const transient = /NSURLErrorDomain\s+Code=-(?:1005|1009)\b/.test(stderr)
      const permanent =
        /authenticat|unauthoriz|forbidden|bad credentials|invalid|reject|\b40[13]\b/i
      if (!transient || permanent.test(stderr)) throw new Error(`Notarytool ${phase} failed`)
      // A known submission must never go back through upload, even on a transport failure.
      if (result && phase === 'submit') return result
      if (result || attempt >= backoff.length) throw new Error(`Notarytool ${phase} failed`)
      console.log(
        `Notarytool ${phase} network interruption; retrying in ${backoff[attempt] / 1000}s`,
      )
      await sleep(backoff[attempt])
    }
  }

  const { id } = await request('submit', file, '--no-wait')
  console.log('Notarization submission', id)
  const result = await request('wait', id)
  if (result.id.toLowerCase() !== id.toLowerCase() || result.status !== 'Accepted')
    throw new Error('Apple notarization did not return acceptance for this submission')
  console.log('Notarization', id, 'Accepted')
}
