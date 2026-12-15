# GitHub Releases

## Release pipeline

Pushing a `v*` tag runs `.github/workflows/release.yml` and the same reusable checks used for PRs; see [continuous integration](continuous-integration.md).
After all five shared check groups pass, `_package-macos.yml` on macOS 15 ARM64 checks the tag, downloads and validates that execution's compiled application, builds the pinned native runtime, prepares the bundled diarization model, and packages and verifies the DMG.
It uploads the verified release files as an Actions artifact; a separate publication job downloads that exact artifact, rechecks source identity and checksums, then creates a GitHub Release **draft**.
Versions containing a prerelease suffix, including `0.1.0-alpha.2`, are marked as prereleases and are not marked Latest.
Tagged releases require protected Developer ID signing and Apple notarization.
For each app and DMG, `notarytool submit --no-wait` returns a submission UUID, then `notarytool wait` checks that ID for `Accepted` before stapling.
Each phase retries only interrupted or offline connections (`NSURLErrorDomain` -1005 or -1009), after 5 and 15 seconds.
Once a valid ID is known, only the wait is retried; before an ID is returned, a lost upload response can require another upload.
Authentication failures, rejection and malformed results stop packaging immediately.
Use the logged submission UUID for follow-up; raw tool diagnostics are suppressed.

The draft contains:

- `RedenCut-<version>-arm64.dmg`: manually installable Apple Silicon package.
- `RedenCut-<version>-arm64.zip`: signed, notarized and stapled app for macOS updates.
- `latest-mac.yml` (or `prerelease-mac.yml` for prereleases): exact ZIP name, version, byte length and SHA-512.
- `SHA256SUMS.txt`: SHA-256 checksums of the distribution files.
- `release.json`: source commit, version, runtime ID, build time, artifact size and checksum.

The workflow installs Node from `package.json` and dependencies from the npm lockfile.
Native source archives and Python packages are checked against the existing runtime locks.
The initial workflow deliberately builds the runtime afresh on each run; it does not depend on a developer machine, a self-hosted runner, or a shared native build cache.
It can take substantially longer than a local package using an already prepared runtime.
The runtime source archives and license material remain inside the app resources.

## Test a release before tagging

1. Ensure `release-test.yml` has been merged into the default branch so GitHub offers its manual trigger.
2. Open **Actions → Release (Test) → Run workflow**.
3. Select a trusted branch and mode: `standard` (default ad hoc), `signed` (protected signing and notarization) or `update-test` (signed with an isolated native upgrade).
4. Wait for all five shared check groups and shared macOS packaging to pass.
5. Open the run's **Artifacts** section and download `release-macos-arm64-<attempt>`.
6. Extract the ZIP and open its `v<version>/` directory for the DMG, `SHA256SUMS.txt`, `release.json` and `release-notes.md`.

**Release (Test)** runs only manually, not when opening a PR.
The signed paths share the tagged packaging checks but produce a test-only `test-mac.yml` and cannot upload a draft.
Manual builds never require a version tag or create a GitHub Release.
Both paths validate the package/lockfile version, macOS arm64 platform and selected source commit.
Standard and signed installers retain the package version; the isolated upgrade pair uses test versions only.
No test reserves or bumps a public release version.
Use `release.json` to distinguish candidates built from different commits with the same version.
Actions artifacts are retained for seven days; download the candidate before expiry.
The test needs the same `HF_TOKEN` setup as a formal release and builds the native runtime afresh.

### Native upgrade rehearsal

`update-test` uses packaged versions `0.0.1` → `0.0.2`, retaining the checkout version as `sourceVersion` in `v0.0.2/release.json`.
Use a disposable Apple Silicon GUI runner with Accessibility permission for System Events and screenshot access, English menus, and loopback port 49372 available.
The workflow installs the older app under a writable run directory with a unique test bundle ID, profile and updater cache.
It opens the native app menu, downloads the actual ZIP through the local feed, adds a bookmark, cancels the dirty sheet, and then accepts it.
Inspect `native-update-evidence-<attempt>` for `restart.jsonl`, `quit.jsonl` and screenshots.
The restart pass switches Settings to Chinese, invokes **检查更新…** from the macOS app menu, checks the Chinese target version notice, then restores English.
Compare the `menu` and `menu-feedback` records with `restart-manual-check-zh-CN.png` and the English screenshots from both passes.
The automatic restart must bring the new process and its editor to the foreground without a Dock click.
Check `foreground-window` against the `new-running` PID and inspect `restart-foreground.png`.
The independent Quit run must stay closed for 15 seconds after replacement before a manual launch.
Check for `cleanup-complete` after `new-running` in each trace.
The restart pass must release its feed port, processes and temporary files before the Quit pass starts.
Missing UI permissions, absent traces, failed validation or wrong versions fail the rehearsal.

### Manual update test kit

Only **Release (Test) → update-test** uploads `manual-update-test-<attempt>`, separately from the release files and native evidence.
The upload precedes the automated rehearsal, so the kit can be available even if that rehearsal fails.
Extract the Actions download, then open the inner `manual-update-test.zip` with Archive Utility to preserve launcher permissions.
The kit contains the signed, notarized `RedenCut-0.0.1-arm64.dmg`, `Start Update Server.command`, `README.md` and `updates/` with the same `test-mac.yml` and `RedenCut-0.0.2-arm64.zip` as the automated run.
Leave the target ZIP compressed.

Follow the [included instructions](../scripts/release/ManualUpdateKit.md) on Apple Silicon.
Copy the old app to a separate writable folder such as `~/Applications/RedenCut Update Test/`, not over your normal app or onto the mounted image.
Start the launcher before opening the copy; if needed, run `python3 "./Start Update Server.command"` in Terminal from the extracted kit folder with Python 3.7 or later.
The server listens only on `127.0.0.1:49372` and maps `latest-mac.yml` requests to `test-mac.yml`.
Test **Restart to update** for automatic relaunch and, from a fresh old copy, **Command-Q** for replacement without relaunch.
Confirm 0.0.2 after manual reopening, then stop the server with Control-C.

### Build a local update pair

On Apple Silicon macOS, use a local shell with Xcode tools, Python 3.7+, installed npm dependencies including Electron, and exactly one valid Developer ID Application signing identity in the login keychain.
Point `REDENCUT_RUNTIME_ROOT` at a prepared arm64 runtime and `REDENCUT_MODELS_PATH` at the models directory containing the installed diarization model.

```sh
export REDENCUT_RUNTIME_ROOT="/path/to/.runtime/darwin-arm64"
export REDENCUT_MODELS_PATH="/path/to/models"
npm run test:update:local
```

The command compiles the working tree and prints a fresh, ignored `dist-electron/local-update-…/` directory.
Each pair has its own test bundle ID, profile and updater cache.
Local signing omits Apple timestamps and notarization; use these files only on the development Mac.
The command does not create release artifacts or change protected signing requirements.

Wait for the loopback server banner, then open **RedenCut.app** directly in the printed writable folder.
The command never opens the editor for you.
Leave `updates/` intact and keep only one server running on `127.0.0.1:49372`.
For a build without a server, run `npm run test:update:local -- --build-only` and later double-click **Start Update Server.command** in that folder before opening the app.
The Terminal fallback is `python3 "./Start Update Server.command"` from the kit directory.

Check that **Restart to update** brings 0.0.2 forward without clicking the Dock.
Stop the server with Control-C and build a fresh pair to test ordinary Quit separately.
After Quit, confirm the updated copy stays closed for 15 seconds before reopening it manually.
Remove only the generated kit folder when finished.

## One-time repository setup

1. Merge the packaging and release workflow commits into `main` before creating the first release tag.
2. Enable GitHub Actions and permit the pinned actions referenced by the workflows, including checkout, Node setup, artifact upload/download, and uv setup.
3. On Hugging Face, use the account that has accepted access conditions for [pyannote/speaker-diarization-community-1](https://huggingface.co/pyannote/speaker-diarization-community-1).
4. Create a read token that can access that model and store it in **Settings → Secrets and variables → Actions → New repository secret**, named `HF_TOKEN`.
5. Ensure repository or organization policy permits the workflow's `contents: write` permission to create Release drafts.
6. Before running signed jobs, create the `macos-release` environment, require a maintainer review and restrict deployments to trusted protected branches and release tags (`v*` with tag creation protected).
   Verify the source SHA and workflow changes before approval.
   Keep `macos-standard` independent and free of Apple secrets.
7. In `macos-release` only, set `CSC_LINK` (base64 Developer ID Application P12), `CSC_KEY_PASSWORD`, `APPLE_TEAM_ID`, `APPLE_ID` and `APPLE_APP_SPECIFIC_PASSWORD`.
   The import step stores the identity and validated notarization profile in an ephemeral runner keychain; cleanup runs even after packaging failure.

Both `release.yml` and `release-test.yml` must [pass all five environment secret names explicitly](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows) to `_package-macos.yml`.
`required: true` checks that each name is mapped, not that it resolves to a value.
After `macos-release` approval, the signing step rejects missing or blank values.
`standard` uses `macos-standard` and skips signing keychain creation and cleanup, so it needs no Apple credentials.

`HF_TOKEN` is supplied only to the credential preflight and model installation steps, not to runtime preparation, offline model checks, packaging or upload.
The existing model downloader sends it only to Hugging Face, and resource staging excludes credentials.
GitHub supplies `GITHUB_TOKEN` automatically; the workflow exposes it as `GH_TOKEN` only to the draft-upload step.
No personal GitHub token or local `gh` installation is required for Actions.

GitHub runner availability, usage limits and billing depend on repository visibility and account settings.
The workflow asserts ARM64 explicitly so an unexpected runner architecture fails before building.

## Creating a release tag

Use a clean `main` checkout containing all changes intended for release, after merging and reviewing the packaging branch.
Do not create the tag from a worktree that still lacks another task's pending changes.
Create the tag from the version recorded in `package.json`, after all intended fixes and the matching lockfile are on `main`.
Keep existing release tags unchanged.

```sh
git switch main
git pull --ff-only origin main
git status --short
# Continue only when the working tree is clean and the intended changes are present.
release_version=$(node -p "require('./package.json').version")
git tag -a "v$release_version" -m "RedenCut $release_version"
git push origin "v$release_version"
```

Open **Actions → Release** and wait for the tagged run to succeed.
Open **Releases**, edit the generated draft's release notes, download the DMG and perform installation and core editing/speech checks.
Publish through **Publish release** only when ready; leave the prerelease option enabled for alpha builds.
The workflow does not publish the draft automatically.

Edit the [draft template](../scripts/release/ReleaseNotes.md) sections in the draft body before publishing.
Under `## Highlights`, keep `### English` and `### 中文` and use one plain Markdown bullet per line.
RedenCut shows the first three for the active language, using English when Chinese is empty.
Put the complete notes under `## Changes`; the app links to that published tag.
The first signed release requires one manual installation for existing beta users.
GitHub automatically offers source archives for the tag; users wanting the app should download the attached DMG.

## Subsequent releases

Each published version gets a new version number and a new tag.
Set the next unused version on the release branch or main checkout, commit both package files, and merge that change into `main` before tagging.
For example, when advancing from alpha.4:

```sh
npm version 0.1.0-alpha.5 --no-git-tag-version
git add package.json package-lock.json
git commit -m "Release 0.1.0-alpha.5"
# Merge the version commit into main if it was prepared on a separate branch.
git push origin main
git tag -a v0.1.0-alpha.5 -m "RedenCut 0.1.0-alpha.5"
git push origin v0.1.0-alpha.5
```

Before tagging, ensure the checkout is main at the intended release commit and is clean.
Use `0.1.0` / `v0.1.0` when releasing the stable version; the suffix-free version produces a draft that is not marked prerelease.
Publishing and choosing Latest remain maintainer decisions in the GitHub Release editor.

## Failed runs and retries

A tag/version mismatch fails before expensive runtime preparation.
Missing `HF_TOKEN`, denied model access, source download failures, failing tests, signing verification failures or checksum failures stop the workflow before draft creation.
After correcting a secret or resolving a transient download error, use **Re-run failed jobs** for the same tagged workflow run.
If code must change, commit the fix and use a new version/tag rather than moving a published tag.

If draft upload was interrupted, rerunning the failed publication job reuses the verified package artifact without preparing the runtime/model or packaging again.
It replaces the verified draft distribution, manifest, checksum and metadata assets; edited draft notes are preserved.
Rerunning failed packaging reuses the matching compiled artifact, prepares the runtime/model again, and repackages.
Compiled and packaged artifacts have seven-day retention; after expiry, rerun all jobs to create fresh artifacts for the same tag rather than attempting to download expired files.
A published Release is never overwritten by the script, including when GitHub release immutability is disabled.
The first successful build from that tag creates the draft; an existing published version requires a new version.
Builds are tied to a source commit, but are not claimed to be byte-for-byte reproducible across runner or build-tool updates.

## Local diagnosis and verification

The Actions steps reuse local commands:

```sh
npm ci
export REDENCUT_MODELS_PATH="$PWD/.runtime/release-models"
npm run setup:runtime
npm run setup:models -- --model diarization-default
npm run check:models -- --model diarization-default
npm run release:prepare
npm run release:draft -- --dry-run
```

Run these on an Apple Silicon Mac from a clean checkout after committing the release scripts.
The workflow supplies `.runtime/release-models` through job-level `REDENCUT_MODELS_PATH`, so installation, offline verification and staging use the same explicit directory across separate Actions steps.
Local commands use the macOS Application Support model directory if no override is supplied; weights do not need to be moved into `.runtime` to be packaged.
Local release preparation also inherits `REDENCUT_RUNTIME_ROOT` for runtime validation and packaging; without it, the checkout’s default runtime is used.
See [runtime directory selection](speech-models-and-dependencies.md#runtime-directory) for shared-runtime usage.
`release:prepare -- --models-path PATH` overrides the environment for that preparation and forwards the resolved directory to `package:mac`; installation must have prepared the same path.
Packaging copies verified diarization weights into the app's `Contents/Resources/models/diarization/<id>/<revision>` directory.
It never downloads model weights.

By default, `release:prepare` runs `check:runtime`, the full application checks including runtime, release, model and tooling tests, packaging, code-signature verification, disk-image verification, and generates `dist-electron/releases/v<version>/`.
CI passes `--build-record dist-electron/build-record.json`, retaining runtime/package verification while using the shared Build output and not repeating the completed shared checks.
It rejects source changes observed during preparation and invalidates old release metadata before attempting a rebuild.
`release:draft -- --dry-run` checks local source identity and artifact checksums and prints the planned command without contacting GitHub or uploading anything.
Actual `release:draft` execution additionally requires an authenticated GitHub CLI, matching local/remote tags, and repository write access; CI already supplies these.
A local dry run does not establish that GitHub credentials, hosted-runner builds or uploads work.

## Checks before tagging

`npm run check` includes the dedicated runtime, release, model and developer-tooling suites.
The PR and main checks workflow runs those offline tooling suites alongside code quality, application build, unit tests, managed-audio integration tests, and base user workflows; it does not provision speech models, package a DMG or upload a release.
Maintenance-command tests also run with the release model-path environment; their subprocesses isolate fixture paths so checks cannot remove the prepared release models.
Its tests parse active workflow YAML and validate standalone literal npm script calls against `package.json`.
Workflow npm entrypoints must remain standalone literal commands or use the documented Docker base wrapper; arbitrary shell composition and dynamic script names fail the guard rather than being silently accepted.
Release orchestration tests execute the actual workflow npm steps against controlled command substitutes, checking order, shared model paths, credential scope and failure stops.
Separate temporary-file tests verify real shared-model installation and staging.
These checks complement a clean macOS release run; they do not certify remote credentials or final DMG installation.

Docker workflows exercise audible playback and export behavior in Linux, not in the packaged macOS app.
The automated checks do not establish clean-machine installation, Gatekeeper behavior, packaged-app playback/export UX, or full transcription quality.
Run those acceptance checks on the downloaded candidate DMG before publishing.
See [macOS packaging](macos-packaging.md) for the bundle layout and local signing limitations.
