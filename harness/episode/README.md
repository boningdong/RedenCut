# Episode performance fixture

See the [measured baseline](Baseline.md) for example results and environment.

With Node 24 and `npm ci` dependencies, run from the repository root:

```sh
npm run profile:episode -- generate .harness-runs/episode-v1
```

Create the parent directory first (`mkdir -p .harness-runs`) and choose a destination that does not yet exist.
Allow about 1.2 GB plus space for editor caches and exports.
Generation is local, requires no models or Docker, and writes `manifest.json` with counts and SHA-256 digests.
Use fresh copies for each editor run.

## Schedule v1

`schedule.json` uses integer frames at 48,000 Hz, seed 43 and exclusive range ends.
Both tracks reuse the same deterministic mono PCM16 source and 7,680 synthetic timed words.
The host has one continuous clip; the guest has 320 clips with 125 ms gaps.

- `ordinary.redencut` has 64 minutes, 32 synchronized cuts and no delay.
- `source.redencut` has the original 64 minutes and 1,920 synchronized cuts.
- `equivalent.redencut` has the same cuts and 1,920 silences baked into 68 minutes of media, with adjusted clip, transcript and cut times.
  It measures equivalent audio only; none of these projects contains native delay objects.

## Native comparison for #69

Copy `source.redencut` to a new project and use the native project writer for its schema version.
For each `blocks[]` entry add `delay.frames / rate` seconds at absolute source position `delay.sourceFrame / rate` to **both** `clipIds`, once per clip.
Use a unique ID per clip, e.g. `${clipId}-${delay.id}`.
Keep original source bounds, media, transcript and redactions.
Set each guest clip's `outputStart` to `guestClips[].bakedStartFrame / rate` by ID if constructing the project directly.
When replaying synchronized edits chronologically instead, insert once across both tracks at `delay.bakedFrame / rate` on the uncontracted timeline and let the editor shift later clips.
Do not shift them twice.

Check the ordinary export against `ordinaryExportFrames` and the equivalent and native exports against `denseExportFrames`.
`delay.exportFrame` is the first silence frame after preceding redactions are removed once across tracks.
Compare samples against the original signal around `delay.sourceFrame` and zeros for the inserted range.
Keep the schedule digest alongside each result.

## Run in Docker

Build the [base harness](../container/README.md) explicitly with a private image tag.
The harness checks both package manifests at startup.
It uses Docker stdio and publishes no ports.
Choose a unique container name per concurrent run and leave about 2 GB free per retained run in addition to Docker build space.

```sh
export REDENCUT_HARNESS_IMAGE=redencut-harness:episode-local
export REDENCUT_CONTAINER_NAME=episode-local
sh harness/container/docker-harness.sh build base
npm run profile:episode -- run .harness-runs/episode-v1 .harness-runs/base ordinary
npm run profile:episode -- run .harness-runs/episode-v1 .harness-runs/base equivalent
```

Repeat with the candidate checkout, identical generator output, Docker resources, host, image and display configuration, writing to `.harness-runs/candidate`.
Use the same tooling on the base checkout when measuring a change to the app.
Each invocation starts a fresh production build and MCP session, copies one project, and waits for the transcript and overview before measuring.
There is no discarded warm-up run.
Avoid other heavy work on the host while profiling.

```sh
npm run --silent profile:episode -- compare .harness-runs/base/ordinary.json .harness-runs/candidate/ordinary.json
npm run --silent profile:episode -- compare .harness-runs/base/equivalent.json .harness-runs/candidate/equivalent.json
```

For a native comparison, add `native.redencut` and a `native` entry to the generated manifest with its new `projectSha256`, actual counts and original schedule digest.
Use `native` as the run variant and compare against `equivalent`.
These UI gestures still exercise redactions; add actual native delay interactions and counters in #69.

## Reading the evidence

Raw result files link to `/workspace/.harness-runs/<id>` inside Docker, mapped to `.harness-runs/container/<id>` on the host.
The run folder retains the action log, screenshots, source copy, captured PulseAudio output and WAV export.
Automatic Playwright DOM tracing and implicit response snapshots are disabled for this suite to avoid copying thousands of transcript nodes per input.
The initial explicit MCP snapshot, dialogs, real input and screenshots use the normal harness.
The probe modifies only the disposable compiled renderer, recording the original and instrumented digests.
It increments two geometry counters and samples existing player diagnostics, DOM position, viewport and approximate Chromium renderer JS heap once per animation frame.
This adds observer overhead, including possible layout work and allocations, on both runs.

`frames` columns are renderer time (ms), playhead left (px), edited player output (s), cumulative underruns, scroll offset and extent (px), overview and detail build counts, and JS heap (bytes).
Heap samples are rounded by Chromium and cover navigation, drags and preview through the pause before export.
Wheel, drag, cancellation and start timings estimate event timestamp to the first observed changed frame.
They exclude hardware input and display latency.
Seek measures player-clock progression after repositioning.
The PulseAudio monitor starts separately after that progression, so startup sound cannot stand in for sustained audio.
Inspect `playback.continuity` for clock loss, gaps between frame observations and unexpected quiet 100 ms windows.
Clock loss measures the largest fall in player time relative to elapsed wall time, even if the clock later catches up.
Loss above 250 ms, observation gaps above 500 ms, FFmpeg timestamp corrections and uncertain capture timing require investigation.
These are evidence warnings; a finding does not identify whether the application, recorder or host caused the interruption.
The first 300 monitor windows must include at least 280 audible windows, allowing up to four half-second pauses.
Quiet windows outside scheduled silence are flagged using the measured recorder startup interval and one window of buffering tolerance.
Legacy captures that include sound before seek lack this timing reference and are explicitly marked unverified.
Do not infer uninterrupted playback or hardware output latency from such records.
Export time includes MCP dispatch and waiting for visible completion.
Three source windows compare 128 frames on either side and the entire inserted silence against the expected unity mix within two PCM16 steps.

The comparison reports nearest-rank median, p95 and maximum where repeated, and absolute and percentage changes.
It checks both viewport geometries, the wheel sequence, gesture release and restoration, and project, media and transcript digests.
Only equivalent-to-native pairing permits a different project and media for the same schedule and edit density.
An increase flags a measurement for investigation; percentage is null at zero baseline.
Review raw outliers and repeat noisy comparisons before attributing a change to the app.
The existing `profile:timeline` and `profile:waveform` checks retain their own budgets.
