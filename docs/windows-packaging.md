# Windows x64 packaging

`npm run package:win` builds a local unsigned, per-user NSIS installer without publishing.
Use native Windows x64 Node at the version in `package.json` and a clean checkout with `npm.cmd ci`.
The first build requires network access for Electron and electron-builder tools including NSIS and 7-Zip.

## Inputs

Supply a trusted, complete `win32-x64` managed runtime built for the same application revision.
Staging executes its native probes, so only use verified inputs.
It must contain FFmpeg, FFprobe, CPU and Vulkan recognition, Python with CPU speech dependencies, `punkt_tab`, required DLLs, licenses and an integrity manifest.
Keep the bundle outside build output and use a short checkout path for deeply nested Python files.
An audio-only build cannot package RedenCut.

Prepare the authorized pinned diarization installation using [model preparation](speech-models-and-dependencies.md) in advance.
Packaging validates it and the repository notices without fetching model weights.
Transcription and alignment remain in-app downloads.
Keep tokens and caches out of all package inputs.

## Build and verify

```powershell
npm.cmd run package:win -- --dir --bundle C:\inputs\runtime --models-path C:\inputs\models
npm.cmd run package:win -- --bundle C:\inputs\runtime --models-path C:\inputs\models
```

Omit either path to use the normal [runtime and model locations](speech-models-and-dependencies.md#runtime-directory).
`--dir` stops at `dist-electron\windows\win-unpacked`; the default target also produces `dist-electron\windows\RedenCut-<version>-x64.exe`.
Use fresh output for each verification run and discard failed runs, including any stale artifacts.
The build checks the unpacked runtime and compares staged files and starter audio under `resources` outside `app.asar` before creating the installer.
Allow space for staging, unpacked output and compression; a compressed payload near the traditional 2 GiB NSIS limit requires explicit full-size verification.
Stop on a size failure and retain the builder error; do not drop required assets.

Record the source commit, Node and builder versions, runtime manifest hash, diarization revision, EXE size, `Get-FileHash` and `Get-AuthenticodeSignature` status.
Repeat with identical inputs and compare payload inventories; timestamps can change installer hashes.
Move the unpacked tree, then run `npm.cmd run check:runtime -- --runtime-root "<moved>\resources\runtime"` with no external media tools or Python on PATH.

Use a clean disposable Windows guest for installation tests.
Check shortcut launch, onboarding, model download, then offline transcription, playback, editing, project save/reopen and export.
Upgrade from an older version with the same app ID and confirm one registration, preserved preferences, models and project access.
Uninstall and verify removal of program files, shortcuts and registration with user data retained.
Fixture builds cannot establish full runtime readiness, installer capacity or guest behavior.
