import { randomBytes } from 'node:crypto'

export function localPair() {
  return pair(`dev.redencut.app.test.local${randomBytes(10).toString('hex')}`)
}

export function nativePair(env) {
  if (
    env.REDENCUT_RELEASE_MODE !== 'update-test' ||
    !/^\d+$/.test(env.GITHUB_RUN_ID) ||
    !/^\d+$/.test(env.GITHUB_RUN_ATTEMPT)
  )
    throw new Error('Native upgrade requires an isolated update-test run')
  return pair(`dev.redencut.app.test.r${env.GITHUB_RUN_ID}a${env.GITHUB_RUN_ATTEMPT}`)
}

function pair(identity) {
  return {
    mode: 'update-test',
    identity,
    previous: '0.0.1',
    target: '0.0.2',
    url: 'http://127.0.0.1:49372/',
    updaterCacheDirName: `${identity}-updater`,
  }
}
