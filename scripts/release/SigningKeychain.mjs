import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, rmSync, writeFileSync, readFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'

// Never include command lines in failures: security and notarytool accept secrets as arguments.
function run(tool, ...args) {
  const result = spawnSync(tool, args, { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`${tool} failed during identity setup or cleanup`)
  return result.stdout
}
const env = process.env
if (!env.RUNNER_TEMP || !env.GITHUB_ENV) throw new Error('Requires an isolated Actions runner')
const keychain = join(env.RUNNER_TEMP, 'redencut.keychain-db')
const p12 = join(env.RUNNER_TEMP, 'redencut.p12')
const previous = keychain + '.previous'
function cleanup() {
  rmSync(p12, { force: true })
  try {
    if (existsSync(previous))
      run(
        'security',
        'list-keychains',
        '-d',
        'user',
        '-s',
        ...JSON.parse(readFileSync(previous, 'utf8')),
      )
  } finally {
    if (existsSync(keychain)) run('security', 'delete-keychain', keychain)
    rmSync(previous, { force: true })
  }
}
function create() {
  for (const name of [
    'CSC_LINK',
    'CSC_KEY_PASSWORD',
    'APPLE_ID',
    'APPLE_TEAM_ID',
    'APPLE_APP_SPECIFIC_PASSWORD',
  ])
    if (!env[name]?.trim()) throw new Error(`Missing ${name}`)
  if (!/^[A-Z0-9]{10}$/.test(env.APPLE_TEAM_ID)) throw new Error('Invalid Apple team')
  const password = randomBytes(32).toString('hex')
  const old = Array.from(
    run('security', 'list-keychains', '-d', 'user').matchAll(/"([^"]+)"/g),
    (m) => m[1],
  )
  writeFileSync(previous, JSON.stringify(old), { flag: 'wx' })
  try {
    writeFileSync(p12, Buffer.from(env.CSC_LINK, 'base64'), { mode: 0o600, flag: 'wx' })
    run('security', 'create-keychain', '-p', password, keychain)
    run('security', 'set-keychain-settings', '-lut', '14400', keychain)
    run('security', 'unlock-keychain', '-p', password, keychain)
    run(
      'security',
      'import',
      p12,
      '-k',
      keychain,
      '-P',
      env.CSC_KEY_PASSWORD,
      '-T',
      '/usr/bin/codesign',
    )
    rmSync(p12)
    run(
      'security',
      'set-key-partition-list',
      '-S',
      'apple-tool:,apple:,codesign:',
      '-s',
      '-k',
      password,
      keychain,
    )
    run('security', 'list-keychains', '-d', 'user', '-s', keychain, ...old)
    const matches = run('security', 'find-identity', '-v', '-p', 'codesigning', keychain)
      .split('\n')
      .filter(
        (line) =>
          line.includes('Developer ID Application:') && line.includes(`(${env.APPLE_TEAM_ID})`),
      )
    if (matches.length !== 1)
      throw new Error(
        'Expected one valid Developer ID Application identity for the configured team',
      )
    const hash = matches[0].match(/\b[A-F0-9]{40}\b/)?.[0]
    if (!hash) throw new Error('Missing signing identity fingerprint')
    run(
      'xcrun',
      'notarytool',
      'store-credentials',
      'redencut',
      '--keychain',
      keychain,
      '--apple-id',
      env.APPLE_ID,
      '--team-id',
      env.APPLE_TEAM_ID,
      '--password',
      env.APPLE_APP_SPECIFIC_PASSWORD,
    )
    appendFileSync(
      env.GITHUB_ENV,
      `CSC_KEYCHAIN=${keychain}\nREDENCUT_SIGNING_ID=${hash}\nREDENCUT_TEAM=${env.APPLE_TEAM_ID}\n`,
    )
  } catch (error) {
    cleanup()
    throw error
  }
}
if (process.argv[2] === 'delete') cleanup()
else if (process.argv[2] === 'create') create()
else throw new Error('Expected create or delete')
