# Speech Models and Dependencies

## Architecture

This document defines model preparation, discovery, credentials and release storage for RedenCut speech features.
Exact models, immutable revisions, file sizes and integrity hashes live in [`speech-worker/models.json`](../speech-worker/models.json); Python dependencies are pinned by `speech-worker/pyproject.toml` and `speech-worker/uv.lock`.

```mermaid
flowchart TD
    Manifest[Versioned model manifest] --> Installer[Shared installer and registry]
    CLI[setup:models CLI] --> Installer
    UI[Application UI downloads] --> Installer
    Installer --> Store[Host shared models directory]
    Store --> Dev[Development application]
    Store -->|read-only mount| Docker[Docker /models]
    Store -->|validate and copy diarization| Stage[Release staging]
    Stage --> Bundled[Application Resources/models]
    Bundled --> Release[Packaged application]
    UserStore[User downloaded models] --> Release
```

The installer stages downloads, verifies file integrity, load-tests new installations and publishes `installation.json` only after success.
CLI preparation and UI downloads reuse `ModelInstaller`, `ModelDownloader` and `ModelRegistry`; a failed download or load test does not publish a ready installation.
Existing valid installations are reused; interrupted staging can be reused by a subsequent preparation command.
A per-model lock prevents two installers from writing the same staging directory concurrently.
The application resolves verified paths and passes them to the Python worker; the worker does not prepare models during analysis.

## Models and runtime tools

| Capability                | Model                                                    | Acquisition                                  | Included in release            |
| ------------------------- | -------------------------------------------------------- | -------------------------------------------- | ------------------------------ |
| Recommended transcription | whisper.cpp multilingual small (`transcription-default`) | UI or CLI; public                            | No; user download              |
| Optional transcription    | whisper.cpp medium and large-v3                          | UI selection or CLI `--model`; public        | No; user download              |
| Transcription smoke       | whisper.cpp multilingual tiny                            | CLI `--set smoke`; public                    | No                             |
| Chinese alignment         | `jonatasgrosman/wav2vec2-large-xlsr-53-chinese-zh-cn`    | UI or CLI; public                            | No; user download              |
| English alignment         | `facebook/wav2vec2-base-960h`                            | UI or CLI; public                            | No; user download              |
| Speaker separation        | `pyannote/speaker-diarization-community-1`               | Authorized developer/release CLI acquisition | Yes; pinned model in Resources |

The application models listed in `speech-worker/models.json` are provisioned separately from runtime tools.
`setup:runtime` prepares FFmpeg, FFprobe, whisper-cli, pinned Python and its locked libraries; it does not install those application models or request Hugging Face access.
Model-free worker unit tests use a separate Python 3.11 environment containing only the locked `unit` dependency group; see [Python unit environment](continuous-integration.md#python-unit-environment).
Whisper is invoked as a native executable; alignment and diarization run in the managed Python worker with WhisperX, PyTorch and pyannote.audio.
Prepared inference is offline and does not receive Hugging Face credentials.
Linux Docker regression and native macOS release verification remain distinct lanes; successful Linux tests do not certify signed macOS distribution.

### Runtime directory

`REDENCUT_RUNTIME_ROOT` selects the installed runtime used by development, `check:runtime`, `runtime:stage`, `package:mac`, `package:win`, and `release:prepare`.
Without an override, these commands use the checkout's `.runtime/<platform>-<arch>` installation when run from the checkout root.
An explicit `check:runtime -- --runtime-root PATH`, `runtime:stage -- --bundle PATH` or `package:win -- --bundle PATH` takes precedence over the environment variable.
Packaging and release preparation inherit the environment variable; no additional runtime argument is required.
This is separate from `REDENCUT_MODELS_PATH`, which selects model weights.

```sh
export REDENCUT_RUNTIME_ROOT=/absolute/path/to/shared/runtime
npm run check:runtime
npm run package:mac
```

`runtime:build` creates a new bundle and does not use `REDENCUT_RUNTIME_ROOT`; use its `--bundle-dir` option to choose build output.
Installed applications always use their bundled runtime rather than developer overrides.

### Windows x64 managed runtime

Use native Windows x64 Node at the version in `package.json`, installed project dependencies, and Windows `tar.exe` with the formats listed below.
Use a short checkout path without spaces for the native builds.
From PowerShell in the checkout root:

```powershell
npm.cmd run setup:runtime
npm.cmd run check:runtime
node.exe scripts/runtime/VerifyRuntimeOperations.mjs
```

The first command builds `.runtime\build\win32-x64-bundle` in a private workspace and installs a verified copy under `.runtime\win32-x64` by default.
`npm.cmd run runtime:build` builds just the bundle.
These builds need network access to the pinned sources and Python packages.
They leave existing component outputs alone and refuse to overwrite a bundle.
For a new build use a fresh `--bundle-dir` on the same volume as the build workspace (`--work-dir` selects its parent).
To reinstall an existing trusted bundle, including after moving it, use:

```powershell
npm.cmd run setup:runtime -- --bundle .runtime\build\win32-x64-bundle --runtime-root C:\rc\current
npm.cmd run check:runtime -- --runtime-root C:\rc\current
```

Keep the source bundle and installation in separate, non-overlapping directories.
Setup validates file hashes, stages a copy and probes it before and after replacement.
`check:runtime` checks the exact Windows file inventory, loads CPU executables and exercises both Python codec import orders without installing anything.
The manifest covers the optional Vulkan executable when present; readiness does not start it or require a Vulkan loader.
Windows setup and readiness require `ffmpeg`, `ffprobe`, `python` and the CPU `whisper-cli` in the manifest, with verified files for each.
An audio-only CI manifest can supply FFmpeg and FFprobe directly to audio tests through `REDENCUT_RUNTIME_ROOT`.
`setup:runtime` rejects that component before replacing an installation, and `check:runtime` reports it as incomplete even when its audio files are intact.
Integrity checks assume a trusted manifest and do not authenticate a third-party bundle.

`manifest.json` locates `bin/ffmpeg.exe`, `bin/ffprobe.exe`, `whisper/cpu/whisper-cli.exe`, `whisper/vulkan/whisper-cli.exe` and `python/python.exe`.
The bundle includes the worker output with its notices, `worker-inputs.json`, audio recipe and `inputs.json`, plus `whisper/inputs.json` and `whisper/LICENSE`.
Keep the build-only audio SDK outside the bundle.
The runtime ID is derived from the sorted file inventory and hashes.
The standalone component commands below remain useful for development.

For local packaging tests, first [prepare the application models](#developer-commands) separately.
Use `npm.cmd run check:models -- --models-path C:\rc\models` to verify the default set and `npm.cmd run check:runtime -- --models-root C:\rc\models` for offline English and Chinese alignment with the selected runtime.
Resource staging requires a validated diarization installation with `installation.json` and the corresponding notices.
Keep the runtime outside `app.asar` at `resources\runtime` and the managed diarization installation under `resources\models`.
This is a development workflow; binary redistribution still requires review of native libraries, model rights and notices.

### Windows x64 audio component

From a short local Windows checkout with the Node version in `package.json`, run these commands in PowerShell:

```powershell
npm.cmd run runtime:build -- --component audio
node.exe scripts/runtime/VerifyWindowsAudio.mjs
```

Use Windows `tar.exe` with xz, gzip, zstd and ZIP support (`tar.exe --version` lists the linked libraries).
The build downloads FFmpeg, LAME, MSYS2, GNU make, diffutils and LLVM-MinGW from `runtime/runtime-lock.json` and checks SHA-256 before extraction.
To build offline, populate `.runtime/build-cache/downloads` with the exact `archive` filenames first.
Remove an invalid cached file before retrying.
The build uses up to four make jobs and requires no system-wide compiler, Python, GPU or models.

`.runtime/build/win32-x64-audio` contains source and tool metadata, license notices, the build recipe and a relocatable `bin` directory.
Keep its build-only `sdk` headers and import libraries beside `bin` until the worker is complete.
The worker checks `inventory.json`, the current audio recipe and the resolved Windows pins before compiling and excludes `sdk` from the portable output.
Build both components from trusted sources in a fresh directory; the local inventory detects accidental changes and does not authenticate a third-party build.
Keep the two executables and their DLLs together.
Move the component aside before rebuilding; the build leaves existing outputs intact.
The verification command copies `bin` into a temporary Unicode path, restricts PATH to System32 and tests WAV, MP3 and AAC/M4A encoding, probing and decoding.
This component has no runtime manifest and cannot be installed with `setup:runtime`.

#### Windows functional checks

The Windows job in [PR and main checks](../.github/workflows/pr.yml) runs the complete application and harness-helper unit suite with up to three workers to limit resource contention.
To reproduce it in a disposable checkout, run these checks before building the audio component:

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd run test:unit -- --maxWorkers=3
node.exe scripts/ci/WindowsSettings.mjs
```

Build and verify the audio component as above, then run the managed integrations and Electron audio check:

```powershell
node.exe --import tsx scripts/ci/StageWindowsAudio.mjs
$env:REDENCUT_RUNTIME_ROOT = "$PWD\.runtime\ci-audio"
npm.cmd run test:integration
node.exe --import tsx scripts/ci/WindowsAudio.mjs
```

Staging copies the binaries and creates an audio-only manifest in `.runtime/ci-audio`, refusing an existing destination.
Use a fresh PowerShell process for the override and discard the staged copy after testing.
The Electron check imports a WAV, splits and mutes a segment, saves and reopens the project in another process, then measures silence and retained audio in the decoded export.
Real playback capture still requires the Linux Docker harness.
The Windows job does not run the separate Python and tooling suites or end-to-end recognition, crash recovery or installer checks.

### Windows x64 recognition component

From a short Windows checkout path without spaces, run `npm.cmd run runtime:build -- --component whisper` with the same Node and `tar.exe` prerequisites.
Move any previous `.runtime/build/win32-x64-whisper` output aside first.
The build verifies the pinned whisper.cpp source, LLVM-MinGW, CMake, Ninja, SPIR-V headers, Vulkan headers and import library, and `glslc` using the same download cache as audio.
It limits Ninja to two jobs and each shader generator to two concurrent compilers.
The build does not install a Vulkan SDK, loader or driver.

The output contains `cpu/whisper-cli.exe`, `vulkan/whisper-cli.exe`, license and build metadata.
Both binaries target a generic x64 CPU without host-specific instruction selection.
CPU inference requires no Vulkan libraries.
Vulkan inference requires an existing system loader and compatible driver.
The Windows adapter disables cooperative matrix kernels for the Vulkan child because Radeon 780M driver 32.0.12033.1030 reports support but crashes during inference with those kernels.
For direct CLI comparisons, use the same setting in a disposable PowerShell process.
With an already provisioned model and 16 kHz mono PCM WAV, run these commands from the output directory:

```powershell
.\cpu\whisper-cli.exe --no-gpu -m $model -f $audio -l zh -t 4 --output-json-full -of cpu-result
$env:GGML_VK_DISABLE_COOPMAT = '1'
.\vulkan\whisper-cli.exe --device 0 -m $model -f $audio -l zh -t 4 --output-json-full -of vulkan-result
```

Check stderr for the device name and actual `using Vulkan0 backend` selection before reporting GPU results.
Compare the two JSON files and record the driver, CLI timings and elapsed times on identical inputs.
This standalone build does not install models or certify full Windows runtime readiness.

### Windows x64 CPU speech worker

Build the audio component first in the same short checkout, then run `npm.cmd run runtime:build -- --component worker`.
Keep the audio output intact: its `bin` directory supplies FFmpeg for WhisperX and shared libraries for TorchCodec.
The build checks both dependency files against the runtime lock, verifies standalone CPython and uv, then exports a frozen `pylock.toml` with CPU wheel URLs and hashes.
Each build uses a fresh package cache and the standalone interpreter's setuptools for the pure Python ANTLR source distribution.
Python, uv and system media tools need no global installation.

Move `.runtime\build\win32-x64-worker` as a unit before rebuilding.
It includes `python\python.exe`, the worker under `python\Lib\site-packages`, `models.json`, `nltk_data`, audio tools and build records.
For a standalone check in a disposable PowerShell session:

```powershell
$root = (Resolve-Path .runtime\build\win32-x64-worker).Path
$env:Path = "$root\bin"
$env:NLTK_DATA = "$root\nltk_data"
$env:PYANNOTE_METRICS_ENABLED = "0"
& "$root\python\python.exe" -B -I -X utf8 -m redencut_speech_worker.nltk_resources
```

For offline inference set `REDENCUT_SPEECH_MANIFEST` to `$root\models.json`, `REDENCUT_MODELS_PATH` to the separately provisioned models directory and both `HF_HUB_OFFLINE` and `TRANSFORMERS_OFFLINE` to `1`.
Run the same interpreter with `-B -I -X utf8 -m redencut_speech_worker` and supply a worker request on stdin.
This development component has no runtime installation manifest and excludes the separately provisioned transcription, alignment and diarization weights.

Two Python wheels bundle voice activity detection (VAD) models under `python\Lib\site-packages`.
Include both files in the license inventory before redistribution:

- faster-whisper: `faster_whisper/assets/silero_vad_v6.onnx`
- WhisperX: `whisperx/assets/pytorch_model.bin`

#### PyAV and shared FFmpeg

The Windows worker resolves the PyAV 15.1.0 source archive from the verified `speech-worker/uv.lock` and checks its SHA-256 before extraction.
It compiles the release's generated C with the pinned portable LLVM-MinGW compiler, CPython headers and the audio component's development files.
The local wheel uses the sibling `bin` DLLs shared with TorchCodec.
The worker excludes `av` from the frozen dependency export because the upstream Windows wheel bundles another FFmpeg with x264 and x265.
Only the local wheel is installed for `av`, offline with its build hash, and `uv pip check` verifies the resulting dependency set.
The build needs no Visual Studio installation.

Before staging completes, fresh processes import PyAV and TorchCodec in both orders, decode a test WAV, inspect loaded DLL paths and check the FFmpeg configuration and license.
Repeat after relocation from the repository root with `$root` pointing at the relocated worker:

```powershell
& "$root\python\python.exe" -B -I -X utf8 scripts\runtime\windows\verify_worker.py
```

For a local rebuild or replacement, move both build directories aside, use the source URLs and digests from `inputs.json` and `worker-inputs.json`, and rerun the audio and worker commands above.
For a compatible FFmpeg source change, review the source pin and recipe first, then rebuild both components together and verify the relocated result.
Keep `build.sh`, `build_pyav.py`, the repository revision, verified source archives and notices with the release evidence.
PyAV's BSD license is under `python\Lib\site-packages\av-*.dist-info\licenses`; FFmpeg and LAME notices are in the worker root.
Final redistribution still requires the complete dependency and data rights review, corresponding sources and replacement instructions, and clean installer verification.

## Shared directory and path selection

Path precedence is **`--models-path` > `REDENCUT_MODELS_PATH` > application default**.
Installing into a custom directory does not persist it as a new application default; pass it again to development, testing or packaging, or export the environment variable.
The argument means the model root, not permission to overwrite unrelated models.

| Platform | Default model directory                                              |
| -------- | -------------------------------------------------------------------- |
| macOS    | `~/Library/Application Support/RedenCut/models/`                     |
| Windows  | `%APPDATA%/RedenCut/models/`                                         |
| Linux    | `$XDG_CONFIG_HOME/RedenCut/models/`, or `~/.config/RedenCut/models/` |

Development uses the platform RedenCut directory even when launched outside the dev wrapper; isolated harness sessions use their own `userData/models` when no override is provided.
The developer CLI uses the platform RedenCut application directory; Docker resolves that host directory before starting a container.
Packaged applications ignore developer model overrides: downloaded models use active `userData/models`, and bundled diarization uses Resources.

```text
models/
├── transcription/transcription-default/<revision>/
│   ├── ggml-small.bin
│   └── installation.json
├── alignment/alignment-zh/<revision>/…
├── alignment/alignment-en/<revision>/…
└── diarization/diarization-default/<revision>/…
```

Every installed model uses `<capability>/<model-id>/<revision>/` and the same installation record.
The revision is fixed by the manifest; file presence alone is insufficient readiness.
Partial downloads live in `.staging/` under the selected model root; `.locks/` contains active installer locks, not model weights.
Installer locks record local process ownership; a retry recovers locks left by an exited local process. Fresh ownerless or foreign-host locks remain protected; confirm no installer is running before manually clearing a foreign or malformed stale lock.

## Three execution scenarios

| Model       | Local development                                        | Local Docker application tests                                                    | Packaged application                                                    |
| ----------- | -------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Whisper     | Shared root `transcription/<id>/<revision>`              | Same host weights mounted at `/models/transcription/<id>/<revision>`              | Writable `userData/models/transcription/<id>/<revision>`                |
| Alignment   | Shared root `alignment/<id>/<revision>`                  | Same host weights mounted at `/models/alignment/<id>/<revision>`                  | Writable `userData/models/alignment/<id>/<revision>`                    |
| Diarization | Shared root `diarization/diarization-default/<revision>` | Same host weights mounted at `/models/diarization/diarization-default/<revision>` | Read-only `Resources/models/diarization/diarization-default/<revision>` |

Docker uses one read-only model mount; test settings, projects and output remain isolated in the run directory.
Docker tests do not write host models, download missing weights or mount an HF token.
Speech E2E preflight checks the default model set before Electron starts; base suites do not require speech models.
A normal MCP/application session may start without models to exercise missing-model UI; model-dependent operations remain unavailable.
An explicitly supplied nonexistent model directory is a configuration error.
Testing UI downloads requires a separate writable disposable model directory; the standard regression mount is intentionally read-only.

## Developer commands

```sh
npm run setup:runtime
npm run check:runtime
npm run setup:models
npm run check:models
npm run dev

# A custom directory applies to each invocation.
npm run setup:models -- --models-path /absolute/path/models
npm run dev -- --models-path /absolute/path/models
sh harness/container/docker-harness.sh build speech
sh harness/container/docker-harness.sh test e2e-speech --models-path /absolute/path/models
```

| Command or selection                        | Scope                                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `check:runtime`                             | Validate the prepared native runtime, executable loading and managed Python dependencies; no model downloads |
| `setup:models` / `--set default`            | Recommended Whisper small, both alignment models and diarization                                             |
| `setup:models -- --set text`                | Recommended Whisper small and both alignment models; no gated diarization                                    |
| `setup:models -- --set smoke`               | Whisper tiny only                                                                                            |
| `setup:models -- --model <id>`              | One manifest model, including optional medium or large-v3                                                    |
| `check:models`                              | Offline identity and file-integrity verification; no download or runtime load test                           |
| `clear:models -- --models-path <directory>` | Explicit developer cleanup; exit the app first; never removes bundled Resources                              |

Public model preparation continues independently if gated diarization fails; the command reports failures and exits nonzero so readiness cannot be mistaken for success.
Application Text editing downloads prepare Whisper/alignment; development diarization guidance points to `setup:models`, followed by Validate.
Development runtime checks point to `setup:runtime`; packaged builds validate supplied resources without developer setup instructions.

## Hugging Face acquisition and user flow

Diarization acquisition requires the developer/release account to satisfy the model repository's access conditions and provide an authenticated read token.
Visit the model page and accept its access requirements, then authenticate with `hf auth login` or explicitly configure a token file with `HF_TOKEN_PATH`.
Credential lookup supports HF token environment variables, then `HF_TOKEN_PATH`, then `HF_HOME/token`, then the standard Hugging Face cache token path.
An explicitly selected missing credential file does not fall through to unrelated credentials.
Public model downloads do not require a token; existing verified diarization or a verified local import does not require authentication.
Credentials are never written into model installation records, release Resources or Docker arguments; download redirects do not forward bearer credentials to other origins.

**Diarization is bundled in application Resources so end users do not need an HF account, gated-model access requests or a token to enable speaker recognition.**
Authorized acquisition still happens during developer/release preparation; bundling does not replace applicable access conditions, license requirements or notices.
If a bundled model is absent or invalid, the application reports a supplied-resource problem; it does not ask the end user to authenticate with HF.

## Importing existing weights

Legacy application models already use the transcription/alignment directory shape and remain usable when integrity checks pass.
Legacy standalone caches and `.runtime/models` are not silently discovered or deleted.
Import them explicitly without redownloading verified pinned files:

```sh
npm run setup:models -- --model diarization-default --import-from .runtime/models
npm run setup:models -- --set text --import-from "$HOME/Library/Caches/RedenCut/speech-models"
```

Imports accept the shared layout, legacy `<id>/<revision>`, legacy `<capability>/<revision>`, or a single model directory when `--model` is specified.
The importer checks pinned file content and performs an offline load test before publishing the shared installation; old markers alone are not trusted.
It copies required weights and generates `installation.json`; it does not remove the source directory.
Old native/provisioning wrappers, standalone Python provisioning/preflight commands and Docker `models install/check` are removed; use the commands above.

## Release preparation

```mermaid
flowchart LR
    Tools[Prepared runtime tools] --> R[Staged Resources/runtime]
    Models[Shared diarization weights] --> Verify[Integrity and notices validation]
    Verify --> M[Staged Resources/models]
    R --> Package[Application package]
    M --> Package
```

Run `setup:runtime` and `setup:models` before `runtime:stage` or `package:mac`.
These commands and [Windows packaging](windows-packaging.md) accept `--models-path`; the environment/default resolution is the same as model preparation.
`StageReleaseResources.mjs` validates the pinned diarization installation and required notices, then copies only its required weights and installation record into `models/diarization/diarization-default/<revision>/` outside `app.asar`.
Missing or invalid required assets fail staging; staging never silently downloads weights.
Whisper/alignment remain user-downloadable and are not copied into the package.
Signing, notarization, clean-machine loading, full third-party inventory and runtime license/replacement requirements remain release verification responsibilities.

## Maintenance

When changing a model or speech dependency, update its manifest or lockfile and this document together.
Record its role, immutable version, integrity, access conditions, install location, supported platforms and verification scope.
Model quality, alignment accuracy, speaker quality, representative memory/runtime and cancellation need dedicated acceptance beyond installation readiness.

## Bundled sentence-splitting data

NLTK's `punkt_tab` data is a runtime dependency, separate from installed Python packages and downloadable alignment models.
The locked upstream archive in `runtime/runtime-lock.json` supplies the English tables used by WhisperX for both English and Chinese alignment.
Runtime builds stage them under `nltk_data/tokenizers/punkt_tab/english/`, retain the upstream README, and inventory the files with SHA-256 checksums.
Application Python jobs and developer runtime probes set `NLTK_DATA` to that runtime generation; the worker excludes user/system data directories and checks loading before transcription.
A missing or invalid bundle returns `alignment-resources-unavailable`, with repair/reinstall guidance instead of an inference failure.
The worker client preflight delegates to the NLTK check, whose command reports a structured ready/unavailable result; process failures and invalid results retain their own error classifications.

Run `npm run check:runtime -- --models-root /absolute/path/to/models` against a prepared runtime and the existing model installation root to additionally run actual EN/ZH alignment inference with empty caches and network connections/downloads rejected.
This synthetic-audio probe verifies dependency completeness and inference execution, not speech accuracy.
When upgrading from the pre-data runtime generation, build into a fresh directory, for example `npm run runtime:build -- --bundle-dir .runtime/build/darwin-arm64-20261011`, then install with `npm run setup:runtime -- --bundle .runtime/build/darwin-arm64-20261011` before staging a release.

## Shared native and Docker build inputs

`runtime/runtime-lock.json` is the authoritative source for native component versions, source archives, hashes, build-tool versions and bundled sentence data.
`scripts/runtime/RuntimeLock.mjs` resolves platform overrides, and `DownloadRuntimeSource.mjs` implements checksum-verified downloads for both macOS and Linux builders.
`platformOverrides.linux` explicitly preserves the Linux harness LAME source choice; components without overrides reuse their shared records.
Platform-specific Python distributions and compiler recipes retain their platform roles; the existing `speech-worker/uv.lock` remains authoritative for Python package resolution, with input hashes checked before either build installs packages.
Dockerfiles arrange build layers and prerequisites; `harness/container/build/` scripts prepare and compile the resolved dependencies and derive their manifest component records from the same configuration.
The platform inventory generators remain separate, and Debian system prerequisites are not locked by this runtime source lock.
