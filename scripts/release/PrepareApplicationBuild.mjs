import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyBuildRecord } from '../ci/BuildArtifact.mjs'

export async function prepareApplicationBuild({
  root = fileURLToPath(new URL('../..', import.meta.url)),
  buildRecord,
  run = execFileSync,
  verify = verifyBuildRecord,
} = {}) {
  if (buildRecord) await verify({ root, recordPath: buildRecord })
  else
    run(
      process.execPath,
      [join(root, 'node_modules/electron-vite/bin/electron-vite.js'), 'build'],
      { cwd: root, stdio: 'inherit' },
    )
}
