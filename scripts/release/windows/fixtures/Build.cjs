const { build, Platform, Arch } = require('electron-builder')
const { writeFileSync, readFileSync } = require('node:fs')
const path = require('node:path')
const { NsisTarget } = require('app-builder-lib/out/targets/nsis/NsisTarget')

if (
  process.platform !== 'win32' ||
  process.env.USERNAME !== 'WDAGUtilityAccount' ||
  process.cwd() !== 'C:\\Fixture'
)
  throw new Error('Fixture builds require the isolated guest workspace')

// Capture the actual compiler input without altering builder's script or commands.
const compile = NsisTarget.prototype.executeMakensis
NsisTarget.prototype.executeMakensis = function (defines, commands, script, options) {
  if (!defines.BUILD_UNINSTALLER) writeFileSync('generated.nsi', script)
  return compile.call(this, defines, commands, script, options)
}
const version = process.argv[2]
writeFileSync(
  'package.json',
  JSON.stringify({
    name: 'rc-fixture',
    version,
    author: 'Fixture',
    description: 'Offline fixture',
  }),
)
let adapter = readFileSync('src/Prerequisite.nsh', 'utf8')
// Fault injection is confined to fixture compiler inputs, never a runtime switch.
if (version === '2.0.0')
  adapter = adapter.replace(
    'StrCpy $2 "interactive"',
    'Delete "$PLUGINSDIR\\Prerequisite.exe"\n  StrCpy $2 "interactive"',
  )
if (version === '3.0.0') adapter = adapter.replace('NDP\\v4\\Full', 'NDP\\RCFixtureMissing')
if (version === '4.0.0') adapter = adapter.replace('${IfNot} ${RunningX64}', '${If} 1 = 1')
writeFileSync('fixture.nsh', `!define RC_HELPER "${path.resolve('Prerequisite.exe')}"\n` + adapter)
writeFileSync(`${version}.nsh`, adapter)
build({
  targets: Platform.WINDOWS.createTarget('nsis', Arch.x64),
  prepackaged: path.resolve('payload'),
  publish: 'never',
  config: {
    appId: 'local.redencut.prerequisite.fixture',
    productName: 'RCFixture',
    artifactName: 'fixture-${version}.exe',
    electronVersion: '40.8.0',
    npmRebuild: false,
    win: { signExecutable: false, signAndEditExecutable: false },
    nsis: {
      include: path.resolve('fixture.nsh'),
      oneClick: true,
      perMachine: false,
      deleteAppDataOnUninstall: false,
      runAfterFinish: false,
      packElevateHelper: false,
    },
  },
}).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
