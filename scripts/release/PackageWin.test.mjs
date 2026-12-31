import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { URL } from 'node:url'
import configuration from '../../electron-builder.config.cjs'
import { createBundleConfig } from '../PackageMac.mjs'
import { packageWindows, windowsBuildOptions, windowsPlan } from '../PackageWin.mjs'
import { punktEntries } from '../runtime/NltkData.mjs'
import { verifyWindowsResources } from './VerifyWindowsResources.mjs'

const { Arch, Platform } = createRequire(import.meta.url)('electron-builder')
const windows = { platform: 'win32', arch: 'x64' }

test('Windows packaging rejects unsupported hosts and ambiguous options before staging', () => {
  for (const host of [
    { ...windows, platform: 'linux' },
    { ...windows, arch: 'arm64' },
  ])
    assert.throws(() => windowsPlan([], host), /Windows x64/)
  for (const args of [
    ['--dir', '--dir'],
    ['--bundle'],
    ['--models-path', '--dir'],
    ['--publish'],
    ['--bundle', ' '],
  ])
    assert.throws(() => windowsPlan(args, windows), /Usage|Duplicate/)
})

test('Windows builds keep explicit x64 targets and unsigned per-user identity across Mac builds', () => {
  const original = globalThis.structuredClone(configuration)
  for (const target of ['nsis', 'dir']) {
    const plan = windowsPlan(target === 'dir' ? ['--dir'] : [], windows)
    const { config, targets, publish } = windowsBuildOptions(plan.target, '模型 resources')
    assert.deepEqual(targets, new Map([[Platform.WINDOWS, new Map([[Arch.x64, [target]]])]]))
    assert.equal(publish, 'never')
    assert.equal(config.publish, null)
    assert.equal(config.win.signExecutable, false)
    assert.equal(config.appId, original.appId)
    assert.equal(config.artifactName, original.artifactName)
    assert.equal(config.directories.output, 'dist-electron/windows')
    assert.equal(config.nsis.perMachine, false)
    assert.equal(config.nsis.deleteAppDataOnUninstall, false)
    assert.equal(config.nsis.oneClick, true)
    assert.equal(config.nsis.include, undefined)
    assert.equal(config.nsis.script, undefined)
    assert.deepEqual(config.files, ['out/**/*', 'package.json'])
    assert.deepEqual(config.win.extraResources, [
      { from: '模型 resources', to: '.' },
      original.mac.extraResources[0],
    ])
    config.files.pop()
    const mac = createBundleConfig({ audioDrop: 'AudioDrop.node' })
    assert.deepEqual(mac.files, original.files)
    assert.deepEqual(mac.mac.target, original.mac.target)
    assert.equal(mac.win, undefined)
  }
  assert.deepEqual(configuration, original)
})

function assertOrder(source, steps) {
  const lines = source.split(/\r?\n/).map((line) => line.trim())
  let previous = -1
  for (const step of steps) {
    const index = lines.findIndex((line) => line === step || line.startsWith(`${step} `))
    assert.ok(index > previous, `missing or out of order: ${step}`)
    previous = index
  }
}

test('locked NSIS source places customInit before app shutdown and replacement', async () => {
  const require = createRequire(import.meta.url)
  const resolveBuilder = createRequire(require.resolve('electron-builder'))
  const manifest = resolveBuilder.resolve('app-builder-lib/package.json')
  const builder = JSON.parse(await readFile(manifest, 'utf8'))
  const lock = require('../../package-lock.json')
  assert.equal(builder.version, lock.packages['node_modules/app-builder-lib'].version)
  const templates = join(dirname(manifest), 'templates/nsis')
  const source = (name) => readFile(join(templates, name), 'utf8')
  const installer = await source('installer.nsi')
  const section = await source('installSection.nsh')
  const user = await source('multiUser.nsh')
  assert.match(user, /KF_FLAG_CREATE[\s\S]+!insertmacro GetDParameter/)
  const init = installer.slice(installer.indexOf('Function .onInit'))
  assertOrder(init, [
    'Function .onInit',
    'SetOutPath $INSTDIR',
    '!insertmacro preInit',
    '!ifdef BUILD_UNINSTALLER',
    'WriteUninstaller',
    '!insertmacro check64BitAndSetRegView',
    '!insertmacro initMultiUser',
    '!insertmacro customInit',
    'FunctionEnd',
    '!include "installSection.nsh"',
  ])
  assert.match(init, /!insertmacro quitSuccess\s+!else\s+!insertmacro check64BitAndSetRegView/)
  const order = [
    'CHECK_APP_RUNNING',
    'uninstallOldVersion',
    'installApplicationFiles',
    'registryAddInstallInfo',
    'addStartMenuLink',
    'addDesktopLink',
    'customInstall',
  ]
  assertOrder(
    section,
    order.map((step) => `!insertmacro ${step}`),
  )
  for (const step of order) assert.ok(!installer.includes(`!insertmacro ${step}`), step)
})

test('fixture rejects unsupported architecture before builder UI and defaults to detection', async () => {
  const adapter = await readFile(new URL('./windows/Prerequisite.nsh', import.meta.url), 'utf8')
  assertOrder(adapter, [
    '!macro preInit',
    '${IfNot} ${RunningX64}',
    'SetErrorLevel 5101',
    'Quit',
    'IfSilent rcModeDone',
    "System::Call 'user32::GetThreadDesktop(i r0) p.r0'",
    "System::Call 'user32::GetUserObjectInformationW(p r0,i 6,p r1,i 4,*i .r2) i.r0'",
    'StrCmp $0 1 rcRestore',
    'rcSilent:',
    'SetSilent silent',
    'rcRestore:',
    '!macro customInit',
    'IfSilent 0 +2',
    'StrCpy $2 "detect"',
    'ExecWait',
  ])
})

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'package 测试-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('staging forwards paths intact and is removed after success or failure', async (t) => {
  const root = await workspace(t)
  const source = join(root, 'runtime input')
  await writeFile(source, 'unchanged')
  const paths = ['--bundle', source, '--models-path', join(root, '模型 files')]
  for (const failure of ['stage', 'afterPack', null]) {
    const calls = []
    const run = packageWindows(windowsPlan(paths, windows), {
      root,
      stage: async ([flag, destination, ...args]) => {
        assert.equal(flag, '--resources-dir')
        assert.deepEqual(args, paths)
        await mkdir(destination)
        if (failure === 'stage') throw new Error('invalid input')
      },
      compile: async () => calls.push('compile'),
      bundle: async ({ config }) => {
        if (failure === 'afterPack') await config.afterPack({ appOutDir: root })
        calls.push('installer')
      },
    })
    if (failure) await assert.rejects(run, failure === 'stage' ? /invalid input/ : /ENOENT/)
    else await run
    assert.deepEqual(
      calls,
      failure === 'stage' ? [] : failure ? ['compile'] : ['compile', 'installer'],
    )
    assert.deepEqual(await readdir(root), ['runtime input'])
    assert.equal(await readFile(source, 'utf8'), 'unchanged')
  }
})

test('packaged probes fail closed on partial speech runtime and changed resources', async (t) => {
  const root = await workspace(t)
  const staged = join(root, 'staged')
  const packed = join(root, 'packed')
  const samples = join(root, 'samples')
  const files = punktEntries.map((name) => ({ path: `nltk_data/tokenizers/${name}` }))
  const assets = [
    'models/diarization/weights',
    'speech-worker/models.json',
    'third-party-notices/license',
  ]
  for (const name of [
    'runtime/manifest.json',
    ...files.map((file) => `runtime/${file.path}`),
    ...assets,
  ]) {
    await mkdir(dirname(join(staged, name)), { recursive: true })
    await writeFile(join(staged, name), 'fixture')
  }
  await mkdir(samples)
  await writeFile(join(samples, 'starter.flac'), 'fixture')
  await cp(staged, packed, { recursive: true })
  await cp(samples, join(packed, 'samples'), { recursive: true })
  const manifest = { files, executables: { python: 'python.exe', 'whisper-cli': 'whisper.exe' } }
  const verify = (result = { status: 'ready', manifest }) =>
    verifyWindowsResources(staged, packed, samples, async (path) => {
      assert.equal(path, join(packed, 'runtime'))
      return result
    })
  await verify()
  for (const status of ['missing', 'wrong-architecture', 'integrity-failed', 'load-failed'])
    await assert.rejects(verify({ status, message: 'fixture' }), new RegExp(status))
  await assert.rejects(
    verify({ status: 'ready', manifest: { ...manifest, executables: {} } }),
    /speech executables/,
  )
  await assert.rejects(
    verify({ status: 'ready', manifest: { ...manifest, files: [] } }),
    /punkt_tab/,
  )
  for (const name of [...assets, 'samples/starter.flac', 'runtime/manifest.json']) {
    await writeFile(join(packed, name), 'damaged')
    await assert.rejects(verify(), /differs/)
    await writeFile(join(packed, name), 'fixture')
  }
  await writeFile(join(packed, 'runtime/cache'), 'extra')
  await assert.rejects(verify(), /Unexpected runtime file/)
})
