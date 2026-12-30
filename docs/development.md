# Development

This section is for developers who want to build, run, or contribute to RedenCut.

## Setup on macOS

### Prerequisites

- `git` and `node.js 24.14.0`, the version pinned in `package.json`, with `npm`.
- Apple command-line developer tools, CMake, Ninja and pkg-config for the initial native runtime build.
- Internet access and disk space for the pinned source archives and Python dependencies.
- The managed runtime currently targets macOS ARM64; Windows and Intel macOS are not certified by this recipe.

### Setup commands

```sh
git clone https://github.com/boningdong/RedenCut.git
cd RedenCut
npm ci

# Prepare native tools and Python dependencies, then the default speech models.
npm run setup:runtime
npm run check:runtime
npm run setup:models
npm run check:models

# Start the desktop app.
npm run dev
```

`setup:runtime` prepares the native tools and Python dependencies needed for speech processing.
Once the runtime is ready, there are two ways to prepare models:

**Command line — install the default set before launching the app**

1. Run `npm run setup:models` to install the default models required for all text editing features, including Whisper Small for transcription, English and Chinese alignment models, and the diarization model for speaker detection.
2. Run `npm run check:models` to verify the installation, then start the app with `npm run dev`.

> [!NOTE]
> For text-only setup without speaker detection, add `-- --set text` to both commands.

**In the app — download or change models after launch**

The CLI setup above installs the default models, so you don’t need to download them again in the app.
Use onboarding or Settings if you want to add or switch models later, or try the setup experience that regular app users see.

1. Open onboarding on first launch, or **Settings → Models & dependencies** later.
2. Select and download a Whisper model, and download any missing alignment models.

> [!WARNING]
> In development, the diarization model must be installed through `setup:models`; onboarding and Settings download only Whisper and alignment models.

## Everyday commands

Run commands from the repository or worktree root.

```sh
npm run dev       	# Start development
npm run build     	# Build application code, not an installer
npm run preview   	# Preview the built application
npm test          	# Run the default tests once
npm run test:watch 	# Rerun affected default tests while editing
npm run check     	# Run the required source, test, tooling, and build checks
```

`check` validates the codebase; `check:runtime` and `check:models` validate installed resources.
The complete command definitions live in [package.json](../package.json).

## Script groups

Scripts are ordered by the following responsibilities:

| Group                   | Commands                                                      | Intended use                                                                               |
| ----------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Development             | `dev`, `build`, `preview`                                     | Everyday application development                                                           |
| Setup                   | `setup:runtime`, `setup:models`                               | Prepare local tools and model files                                                        |
| Validation              | `check`, `check:runtime`, `check:models`                      | Check the codebase or installed resources                                                  |
| Formatting and analysis | `format`, `format:check`, `lint`, `deadcode`, `typecheck`     | Individual source-quality checks                                                           |
| Maintenance             | `clear:onboarding`, `clear:models`                            | Explicit local-data cleanup; exit the app first                                            |
| Distribution            | `package:mac`, `release:prepare`, `release:draft`             | Maintainer packaging and release entrypoints                                               |
| Windows distribution    | `package:win`                                                 | [Unsigned x64 packaging](windows-packaging.md)                                             |
| Runtime helpers         | `runtime:build`, `runtime:stage`                              | Lower-level building and staging; normal setup and packaging entrypoints are preferred     |
| MCP server              | `harness:mcp`                                                 | Direct server entry; use the Docker MCP launcher for container acceptance                  |
| Performance             | `profile:timeline`, `profile:waveform`                        | Developer benchmarks                                                                       |
| Default tests           | `test`, `test:watch`                                          | Run once or iterate in watch mode                                                          |
| Selected test groups    | `test:unit`, `test:integration`, `test:python`                | Runtime-free JS/TS units, managed-audio integrations, and separately prepared Python units |
| Tooling tests           | `test:runtime`, `test:models`, `test:release`, `test:tooling` | Suites included in `check`, also callable for diagnosis                                    |
| Harness runners         | `test:harness`, `test:harness:faults`, `test:harness:all`     | Integration runners normally invoked through Docker                                        |
| Product E2E runners     | `test:e2e:base`, `test:e2e:speech`, `test:e2e:all`            | Product runners normally invoked through Docker                                            |

Use the Docker harness for integration and product E2E runners; see the references below for prerequisites and UI acceptance.
The timeline benchmark measures history retention and edit comparison, not end-to-end UI latency; see the [CoW performance report](superpowers/reports/2026-09-27-timeline-cow.md).

## Technical references

| Topic                                      | Documentation                                                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Architecture and code standards            | [Architecture](architecture-standards.md), [coding standards](coding-standards.md), [file organization](file-organization-standards.md) |
| Transcript tasks, reruns, and presentation | [Transcript processing](transcript-processing.md)                                                                                                 |
| Speech runtimes, models, and credentials   | [Speech models and dependencies](speech-models-and-dependencies.md)                                                                               |
| Automated tests and UI acceptance          | [Docker harness](../harness/container/README.md), [product E2Es](../e2e/README.md), [acceptance scenarios](../e2e/scenarios/README.md)                          |
| PR and release checks                      | [Continuous integration](continuous-integration.md)                                                                                               |
| Build a macOS package or prepare a release | [macOS packaging](macos-packaging.md), [GitHub Releases](github-releases.md)                                                                 |
