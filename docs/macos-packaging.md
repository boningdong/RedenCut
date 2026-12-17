# macOS packaging

## Local test builds

Run `npm run package:mac` on an Apple Silicon Mac after `npm ci`, `npm run setup:runtime` and `npm run setup:models -- --model diarization-default` have completed.
The managed runtime is selected by `REDENCUT_RUNTIME_ROOT`, otherwise the checkout’s `.runtime/<platform>-<arch>` directory; the pinned diarization model must be in the shared model directory (default macOS Application Support/RedenCut/models), or explicitly selected with `--models-path`. Packaging validates and copies diarization into application Resources so users need no Hugging Face access request; it does not acquire credentials or download weights.
Use `npm run package:mac -- --dir` to build the application bundle without a DMG.
For an isolated release preparation, export `REDENCUT_MODELS_PATH="$PWD/.runtime/release-models"` before model installation and packaging.
Both `package:mac` and `release:prepare` accept `--models-path PATH`, which takes precedence over that environment variable.
To reuse a shared runtime for checking and packaging, set `REDENCUT_RUNTIME_ROOT`; see [runtime directory selection](speech-models-and-dependencies.md#runtime-directory).

The output is `dist-electron/package/RedenCut-<version>-arm64.dmg`, with the application under `dist-electron/package/mac-arm64/RedenCut.app`.
The version comes from `package.json`; the app ID is `dev.redencut.app`.
This first packaging target is macOS arm64 only; Intel, Windows, and automatic updating are not included.

The script builds the Electron application, stages and checks the existing managed runtime and model, packages the application, adds the managed resources after Electron signing, re-signs the outer application bundle, and checks the runtime again at its final installed-bundle path.
For CI, `--build-record dist-electron/build-record.json` instead validates and uses the existing compiled `out/` files without rebuilding; source identity, target and file checksums must match the record.
The default command still builds first; runtime/model staging and package verification remain enabled in both modes.
Temporary resource staging directories are removed on completion or failure; downloader caches remain under `.runtime/`.
Packaging writes the standard build/output directories and must not run concurrently with another build of this checkout.

## Contents and signing

Compiled application code and production JavaScript dependencies are inside `app.asar`.
Native runtime files, Python packages, worker source, the model manifest, bundled diarization weights, and third-party notices are outside the archive in `Contents/Resources`.
`Contents/Resources/samples` contains eight lossless FLAC recordings from `src/assets/samples`, four per language.
Opening the onboarding sample uses the managed FFmpeg runtime offline to decode only the current language into four project-local PCM16 WAVs.
Saved projects retain those WAVs and do not depend on the installed sample resources.
Whisper and alignment models remain user-managed downloads through onboarding and Settings; they are not copied from the developer's personal application data.
The runtime's source archives, build evidence and license inventory travel with the runtime.

Default local and standard test builds use ad-hoc signing and are not Apple-notarized.
No Apple developer account, certificate, publishing token or updater is required.
The Electron bundle is signed with JIT and library-validation exceptions required by this local ad-hoc build.
The native runtime retains its existing ad-hoc signatures so its verified hash inventory stays valid. It enters the bundle after Electron signing because the signing tool scans every bundled file before applying ignore rules; copying it with preserved relative symlinks and re-signing only the outer application avoids exhausting file descriptors on the release runner.
For [protected signed builds](github-releases.md), the same deferred copy is verified before signing each resolved Mach-O file once and updating only its staged manifest records, including symlink aliases.
The runtime is revalidated, AudioDrop signed, feed identity sealed in the bundle, and the completed app signed, notarized and stapled before ZIP creation.
The separate signed DMG is also notarized, stapled and assessed.

A browser-downloaded build may be blocked by Gatekeeper, including a developer-verification or damaged-app message.
See [Apple's installation guidance](https://support.apple.com/102445).
A locally built app opening successfully does not establish the first-download experience on another Mac.

## Validation

Run `npm run check` for source and tooling regressions, including the runtime test suite.
Run `npm run check:runtime` to validate the prepared native runtime, executable loading and managed Python dependencies.
After packaging, verify the bundle with `codesign --verify --deep --strict --verbose=2 dist-electron/package/mac-arm64/RedenCut.app` and the disk image with `hdiutil verify dist-electron/package/RedenCut-<version>-arm64.dmg`.
The packaging script additionally validates the runtime file inventory, executable loading, Python imports and short audio decoding probes from the packaged location.

A real installation trial still needs a separate Mac or clean user environment: browser download, copy to Applications, first launch, resource preparation, import/playback, transcription, save/reopen, export, and replacing the app while retaining user data.
Docker UI acceptance does not certify a macOS bundle, Gatekeeper or native macOS dialogs.
A local test package is not evidence that all public-release compatibility and third-party distribution checks are complete.

## GitHub publication

For tag-triggered builds and Release drafts, follow [GitHub Releases](github-releases.md).
The Actions workflow reuses this packaging command after preparing the runtime on its ARM64 runner.
Its compiled application comes from the same execution's shared Build job; see [release build transfer](continuous-integration.md#release-build-transfer).

## Project document packages

The shared `src/shared/AppIdentity.json` supplies application identity and the `.redencut` extension to both runtime constants and the packager.
The macOS bundle exports `dev.redencut.project`, conforming to `com.apple.package` and `public.content`, and declares RedenCut as its editor and owner.
Project documents use the separately bundled `project-document.icns` icon; the application icon is configured independently.
The project remains a directory on disk; its contents and project schema are unchanged.
The packager verifies the generated `Info.plist` declaration and referenced document icon before accepting its output.

Install the built application in Applications so Launch Services can discover the declarations.
Finder presents existing and newly saved `.redencut` directories as documents; their internal files remain accessible through Show Package Contents.
The macOS Open dialog selects project documents, while other platforms retain directory selection.
Finder opens are routed through the existing startup queue and project transition flow, including unsaved-change handling.

For development, install a build with these declarations once, then continue using `npm run dev` and its Open command.
Finder double-click opens the installed application, not the development server; rebuild/reinstall when validating installed-app code changes.
Do not modify the dependency's generic Electron.app or force the user's default application association.

Native acceptance must cover existing and new projects, Open-dialog double-click and cancellation, Finder cold/warm opens, and unsaved-change save/discard/cancel.
Also verify Show Package Contents and save/reopen with a project name containing spaces or non-ASCII characters.
Docker's prepared dialogs and unit tests do not prove these native macOS behaviors.
