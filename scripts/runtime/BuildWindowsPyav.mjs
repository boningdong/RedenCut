import { execFileSync } from 'node:child_process'
import { copyFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sha256File } from './RuntimeIntegrity.mjs'
import { downloadWindowsInputs, validateWindowsInputs } from './WindowsBuildInputs.mjs'

export async function buildPyav({ projectRoot, root, worker, audio, env, uv, llvmMingw }) {
  const run = (exe, args) => execFileSync(exe, args, { cwd: root, env, stdio: 'inherit' })
  const python = env.UV_PYTHON
  const scripts = join(import.meta.dirname, 'windows')
  const pyav = JSON.parse(
    execFileSync(python, ['-B', '-I', join(scripts, 'pyav_source.py'), worker], { env, cwd: root }),
  )
  const archives = await downloadWindowsInputs(
    projectRoot,
    validateWindowsInputs('worker', { pyav, llvmMingw }),
  )
  for (const archive of Object.values(archives))
    run(join(env.SystemRoot, 'System32', 'tar.exe'), ['-xf', archive])
  const compiler = join(root, llvmMingw.archive.slice(0, -4), 'bin', 'clang.exe')
  const recipe = join(scripts, 'build_pyav.py')
  run(python, ['-B', '-I', recipe, pyav.version, join(audio, 'sdk'), compiler])
  const wheel = join(root, `av-${pyav.version}-cp311-cp311-win_amd64.whl`)
  const wheelSha256 = await sha256File(wheel)
  await writeFile(join(root, 'av.txt'), `av==${pyav.version} --hash=sha256:${wheelSha256}\n`)
  run(uv, [
    'pip',
    'install',
    '--offline',
    '--no-index',
    '--find-links',
    root,
    '--only-binary',
    'av',
    '--no-deps',
    '--require-hashes',
    '--python',
    python,
    '-r',
    'av.txt',
  ])
  await copyFile(recipe, join(root, 'worker', 'build_pyav.py'))
  return { ...pyav, license: 'BSD-3-Clause', wheelSha256, recipeSha256: await sha256File(recipe) }
}
