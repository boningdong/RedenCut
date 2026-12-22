# Continuous Integration

## Entry Workflows and Shared Checks

[`pr.yml`](../.github/workflows/pr.yml) runs for PRs targeting `main` and pushes to `main`.
[`release.yml`](../.github/workflows/release.yml) runs for `v*` tags.
[`release-test.yml`](../.github/workflows/release-test.yml), displayed as **Release (Test)**, runs manually for a selected branch.
All three call the same five underscore-prefixed reusable check workflows; those files run only through `workflow_call`.
The underscore is a repository naming convention, not a GitHub privacy setting.

| Group             | Shared workflow                                                         | Environment and requirements                                                                                                |
| ----------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Code quality      | [`_code-quality.yml`](../.github/workflows/_code-quality.yml)           | Ubuntu, pinned Node, npm dependencies; formatting, lint, unused-code analysis, and TypeScript are separate steps in one job |
| Build             | [`_build.yml`](../.github/workflows/_build.yml)                         | macOS arm64, pinned Node, npm dependencies; compiles application code and uploads it with a build record                    |
| Unit tests        | [`_unit-tests.yml`](../.github/workflows/_unit-tests.yml)               | Separate Ubuntu JavaScript/TypeScript and Python jobs; no installed audio runtime, running Electron, or speech models       |
| Integration tests | [`_integration-tests.yml`](../.github/workflows/_integration-tests.yml) | Ubuntu with Docker; base image supplies managed FFmpeg/FFprobe, Electron, virtual display and private virtual audio         |
| User workflows    | [`_user-workflows.yml`](../.github/workflows/_user-workflows.yml)       | Same Docker base image; runs the existing base product E2Es without speech models                                           |

Unit tests also run the existing runtime, model, release, maintenance, and workflow-tooling suites.
Those suites use temporary fixtures and controlled command substitutes; they do not provision models or create real release packages.
Integration tests include application `*.integration.test.ts` files and normal harness `*.integration.ts` files, excluding the fault suite.
The test-membership guard checks that application unit and integration groups together cover the complete default application/harness-helper scope without overlap.

Full command definitions live in [`package.json`](../package.json).
`npm test` retains its original complete application/harness-helper scope, including real FFmpeg tests, and therefore needs the managed audio runtime.
`npm run check` retains the existing developer verification scope; Docker workflows and the separately prepared Python unit environment are explicit additional commands.

## Local Command Reference

Run from the checkout root after `npm ci`, using the Node version pinned in `package.json`.
The linked workflow files define the selected checks and their GitHub execution steps; this reference explains how to invoke those checks locally, not a second executable PR flow.
No Task dependency, Taskfile, or additional local PR runner is required.

| Group                                        | Local commands                                                                                                                |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Code quality                                 | `npm run format:check`, `npm run lint`, `npm run deadcode`, `npm run typecheck`                                               |
| Build                                        | `npm run build`                                                                                                               |
| JavaScript/TypeScript unit and tooling tests | `npm run test:unit`, `npm run test:runtime`, `npm run test:models`, `npm run test:release`, `npm run test:tooling`            |
| Python unit tests                            | Prepare the [Python unit environment](#python-unit-environment), then run `npm run test:python` with its interpreter selected |
| Integration tests                            | Run `test:integration` and normal `test:harness` through the Docker commands below                                            |
| User workflows                               | Run the Docker base E2E command below                                                                                         |

To reproduce the additional maintenance regression with an inherited release model path:

```sh
REDENCUT_MODELS_PATH="$PWD/.runtime/release-models" npm run test:unit -- harness/tests/clear-app-data.test.ts
```

The ordinary build works with uncommitted changes.
The macOS Build job runs `node --test scripts/release/MacSigning.test.mjs` against an Apple-signed system binary to verify that `codesign` evaluates the team requirement and rejects a different team without signing credentials.
It also runs `node --test scripts/release/NativeUpgradeLifecycle.test.mjs` with a windowless Electron fixture to verify that cleanup after Playwright disposal leaves the feed port and profile ready for the next pass.
CI additionally runs `node scripts/ci/BuildArtifact.mjs write` from a clean macOS arm64 checkout to prepare the checked build record; local compilation alone does not need that record.
For local release preparation and its installed-runtime/model requirements, follow [GitHub Releases](github-releases.md#local-diagnosis-and-verification).
Draft publication is a separate explicit action, not part of running local checks.

## Python Unit Environment

Use Python 3.11 and the uv version recorded in [`runtime/runtime-lock.json`](../runtime/runtime-lock.json).
The worker's `unit` dependency group shares [`speech-worker/uv.lock`](../speech-worker/uv.lock) with production dependencies but installs only the small packages needed by model-free tests.

From the checkout root:

```sh
uv sync --project speech-worker --locked --only-group unit --python 3.11
REDENCUT_TEST_PYTHON="$PWD/speech-worker/.venv/bin/python" npm run test:python
```

The test command requires that prepared environment; it does not install packages or download models implicitly.
If worker dependency files change, regenerate their recorded hashes using `node scripts/runtime/UpdatePythonDependencyHashes.mjs` and validate the resulting lock diff.
Real speech inference is not covered by these unit tests.

## Docker Checks

Build the base image explicitly, then run the required suites through the [container entrypoint](../harness/container/README.md#run-tests).
CI passes an empty disposable model directory so pre-existing developer model files cannot affect the result.
To use the same isolated model directory locally:

```sh
# Explicit preparation: creates test directories, then builds the image.
node scripts/ci/CiEnvironment.mjs prepare-docker
sh harness/container/docker-harness.sh build base

# Application integrations and normal harness integrations.
sh harness/container/docker-harness.sh run base --models-path .runtime/ci-models -- npm run test:integration
sh harness/container/docker-harness.sh run base --models-path .runtime/ci-models -- npm run test:harness

# User workflows, including actual virtual-audio playback and export checks.
sh harness/container/docker-harness.sh test e2e-base --models-path .runtime/ci-models
```

Image preparation needs Docker Engine and network access; the test commands require the prepared image and do not build it implicitly.
Direct `npm run test:integration` is also available with an installed managed audio runtime, but use Docker for harness and user-workflow tests to avoid opening host Electron windows or using host audio.
The existing `test harness` shortcut includes deliberate-crash tests; shared PR and release checks use `run base -- npm run test:harness` instead.
Do not replace that command with `test:harness:all` or a fault mode.

The Linux container builds its own copied application source when starting.
That build is separate from the macOS compiled application used for packaging; Linux success is not macOS distribution certification.
Container evidence is retained under `.harness-runs/container/` and uploaded by the integration/user workflow jobs, including after test failures.
Uploads are limited to test-owned directories with seven-day retention; hosted-runner ownership correction applies only to container evidence, not the checkout.

## Release Build Transfer

Every release tag and manual release test reruns the shared checks against its selected commit.
Both entries call [`_package-macos.yml`](../.github/workflows/_package-macos.yml) after all five groups pass, passing the exact artifact ID returned by the Build job in the same workflow execution.
It does not search for an earlier PR build.

`dist-electron/build-record.json` records the source commit, package version, npm lockfile hash, macOS arm64 target, and complete compiled-file checksums.
Packaging rejects changed, missing, extra, or symlinked compiled files and requires the source checkout to remain clean.
The build artifact contains `out/` and its record, not dependencies, models, or runtime bundles.
The packaging job installs its own npm dependencies and prepares the existing native runtime and bundled diarization model.

CI supplies `--build-record dist-electron/build-record.json` to release preparation so packaging validates and uses the compiled application without rebuilding it or repeating the completed shared checks.
Default local packaging/release commands retain build-first behavior and their existing checks.
Shared packaging uploads the verified DMG, checksums, source metadata and release notes as a seven-day Actions artifact.
Protected `signed`, `update-test` and tagged jobs additionally produce an updater ZIP and manifest.
`update-test` verifies a loopback upgrade on macOS after deleting the signing keychain; the default `standard` job needs no Apple credentials.
Only `update-test` builds and notarizes a second DMG for the previous version and uploads a separate [manual kit](github-releases.md#manual-update-test-kit) before the native rehearsal.
Its packaging job allows 300 minutes for the extra notarization and artifact transfer; other modes retain 240 minutes.
The macOS Build job checks the inner ZIP and executable launcher with local fixture files.
Only the formal release entry has a publication job, which downloads that exact package artifact and validates source identity and checksums again before creating or refreshing a release draft.
Only that publication job has repository write permission; manual tests never create tags or GitHub Release drafts.
This is a source/output consistency check, not a claim of reproducible builds or an independent signed provenance attestation.
For credentials, package verification, retries, and draft publication, see [GitHub Releases](github-releases.md).

## Crash recovery

[Crash recovery](../.github/workflows/recovery.yml) runs on pushes to `main` and manual dispatch only.
To reproduce it in a clean worktree with Docker running, use the repository Node version and a unique base tag:

```sh
npm ci
export REDENCUT_HARNESS_IMAGE="redencut-harness:recovery-$(uuidgen)"
node scripts/ci/CiEnvironment.mjs prepare-docker
sh harness/container/docker-harness.sh build base
sh harness/container/docker-harness.sh run base --models-path .runtime/ci-models -- npm run test:harness:faults -- --reporter=default --reporter=junit --outputFile=.harness-runs/faults.xml
node --test harness/tests/recovery.container.mjs
```

The first suite checks deliberate crashes, process termination, cleanup and restart.
The second uses [Docker MCP](../harness/container/README.md#mcp-entry) to force-terminate saved and untitled projects, postpone and restore unsaved changes, cancel and confirm discard, and check clean relaunch and saved media.
CI runs both after a successful build even if the fault suite fails.
The `recovery-evidence-<attempt>` artifact retains the `.harness-runs/container/` test logs, generation events and native dialog screenshots for seven days, including on test failure.
Use the run IDs in `recovery.log` to locate each case.

## Deferred Checks

Automatic real speech inference and additional packaged-macOS application behavior tests are deferred in [issue #8](https://github.com/boningdong/RedenCut/issues/8).
Their existing manual commands remain available.
Existing release runtime, signing, document-type, DMG, checksum, and draft-publication safeguards remain enabled.
