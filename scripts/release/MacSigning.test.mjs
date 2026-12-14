import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { verifyTeamSignature } from './MacSigning.mjs'

test('rejects missing or malformed teams before evaluating a signing requirement', () => {
  for (const team of [undefined, '', 'TESTTEAM01" or true']) {
    assert.throws(() => verifyTeamSignature('/usr/bin/true', team), /Invalid Apple team/)
  }
})

test(
  'codesign parses the inline requirement and rejects a different team',
  {
    skip: process.platform !== 'darwin',
  },
  () => {
    const binary = '/usr/bin/true'
    execFileSync('codesign', [
      '--verify',
      '--strict',
      '--deep',
      '-R',
      '=anchor apple generic',
      binary,
    ])
    // Exit 3 means a valid signature failed the requirement. A filename or syntax error exits 1.
    assert.throws(() => verifyTeamSignature(binary, 'TESTTEAM01'), { status: 3 })
  },
)
