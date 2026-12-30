# Windows speech benchmark

Run this developer tool on a physical Windows x64 machine with a Radeon 780M and Node 24.14.0.
Install the repository dependencies with `npm.cmd ci` before running.
The command consumes local files and starts fresh processes for each trial; it does not install runtime components or fetch models.

## Prepare an isolated run

Use verified Windows builds of the locked whisper.cpp version, with the CPU and Vulkan executables and their DLLs in separate directories.
Provide an authorized multi-speaker 16 kHz mono 16-bit PCM WAV and a compatible Whisper model.
Choose `en` or `zh`.
Both modes set `GGML_VK_DISABLE_COOPMAT=1` only for the Vulkan process to avoid cooperative matrix crashes on Radeon 780M driver 32.0.12033.1030.
The per-trial diagnostics record this override.
Keep the machine on stable power and close competing workloads.

Save a local `settings.json` outside Git, replacing the example paths and revision with the verified runtime revision and absolute paths on your machine.
Choose an output directory that does not exist under an existing writable parent, separate from the inputs.

### Recognition only

Use `"mode": "recognition"` to compare CPU thread counts and Vulkan without worker dependencies or FFprobe.
The tool reads the duration from the RIFF/WAVE headers and checks the PCM format and frame count.
Only recognition timings, text and segment differences are available in this mode.

```json
{
  "mode": "recognition",
  "revision": "replace-with-runtime-commit",
  "audio": "C:/fixtures/conversation-16k.wav",
  "language": "zh",
  "model": "C:/models/ggml-small.bin",
  "cpu": "C:/runtime/cpu/whisper-cli.exe",
  "vulkan": "C:/runtime/vulkan/whisper-cli.exe",
  "output": "C:/benchmarks/recognition-01"
}
```

### Full analysis

Use `"mode": "full"` or omit `mode` for full analysis.
This requires the matching runtime's Python with CPU-only Torch and `redencut_speech_worker` installed under `Lib/site-packages`, a worker root containing `models.json`, NLTK data containing `punkt_tab`, FFprobe beside FFmpeg and complete alignment and diarization model snapshots.
Use the alignment snapshot for the selected language.
Every Python child uses `PYTHONUTF8=1`, `PYANNOTE_METRICS_ENABLED=0`, offline Hugging Face and Transformers settings, and private work, home, profile, temporary and cache directories under `output/private`.
The worker uses three Torch threads and one OpenBLAS thread throughout the matrix to match Windows worker verification.
Preflight checks the installed package paths, CPU-only Torch, UTF-8 round trip and local sentence tables.

```json
{
  "mode": "full",
  "revision": "replace-with-runtime-commit",
  "audio": "C:/fixtures/interview.wav",
  "language": "zh",
  "model": "C:/models/ggml-small.bin",
  "alignment": "C:/models/alignment-zh/snapshot",
  "diarization": "C:/models/diarization-default/snapshot",
  "cpu": "C:/runtime/cpu/whisper-cli.exe",
  "vulkan": "C:/runtime/vulkan/whisper-cli.exe",
  "device": 0,
  "threads": [1, 2, 4, 8],
  "repetitions": 3,
  "python": "C:/runtime/python/python.exe",
  "worker": "C:/runtime",
  "nltk": "C:/runtime/nltk_data",
  "ffprobe": "C:/runtime/bin/ffprobe.exe",
  "output": "C:/benchmarks/interview-01"
}
```

### Validate full analysis before measuring

Use an exclusive window with no competing Windows or WSL builds, tests, reviews or servicing.
Make a separate full settings copy for smoke with a fresh output path and the same Mandarin conversation, models and executables as the intended matrix.

```powershell
npm.cmd run profile:speech -- smoke C:\benchmarks\smoke.json
```

This runs one untimed full analysis with Vulkan device 0, four host threads, CPU alignment and CPU speaker identification.
Check exit 0, `smoke-result.json` with `performanceValidity: VALID`, `smoke-ordering.txt`, `smoke-diagnostics.json` and `inputs.json`.
The legacy `status: passed` means that the performance gate completed. Inspect `alignmentOrdering` separately.
Confirm correct Mandarin text, selected device, nonempty bounded aligned units and turns, multiple speakers and completed attribution.
Smoke produces no comparison or benchmark timings and contributes no warm-up samples.
Resolve any failure before retrying in a fresh directory.

### Run either mode

From the repository root in Windows PowerShell:

```powershell
npm.cmd run profile:speech -- run C:\benchmarks\settings.json
```

For acceptance, link the fresh smoke output directory as the final argument to the full run:

```powershell
npm.cmd run profile:speech -- run C:\benchmarks\settings.json C:\benchmarks\smoke-output
```

Use the same settings except for the fresh `output` directory. The command checks the smoke settings, input hashes and ordering evidence before launching trials.
Without that argument a full report covers the matrix alone and cannot establish smoke clearance.

The example shows the default threads, device and repetitions.
Keep these defaults for the standard comparison unless the Radeon has a different Vulkan index.
Custom CPU lists must include four threads and at least one other distinct count.
The Vulkan trial always uses four host threads.
For the combined comparison run one full matrix per role in separate cleared windows with distinct outputs and caches.
If a run is interrupted or overlaps competing work, exclude the entire run, retain diagnostics and repeat smoke before a new matrix.

## Read the evidence

`inputs.json` records settings, hashes, host inventory, CPU Torch identity and serial trial order.
Round zero warms up every configuration and is excluded from the timing statistics.
Subsequent rounds rotate the starting configuration.
Each recognition clock covers the CLI process, loading, inference, JSON read and validation.
In full mode the CPU alignment and diarization clocks cover separate worker requests including process startup and model loading.
Each trial aligns its own transcript, so text differences can affect downstream timings.
Total elapsed time runs from the start of analysis through speaker attribution and validation, excluding preflight, input hashes and benchmark report writes.

Read `summary.txt` for medians and ranges in milliseconds and `results.json` for every sample and comparison against the first measured four-thread CPU trial.
Compare the recognition column to isolate transcription performance.
Text comparison uses the exact joined transcript; segment, aligned unit and speaker interval comparisons pair entries by index and show missing counterparts as `null`.
Insertions may shift later entries.
Times within transcripts are seconds.
Word counts cover word-granularity units; other granularities contribute to the aligned unit count.
Full samples also include `analysis` with counts by granularity, model provenance, speaker count and attribution counts.
Speaker labels are numbered by first appearance for comparison.
No particular speed or text equality is assumed.

Inspect each trial's full whisper.cpp JSON, `-sample.json` and `-diagnostics.json` for timed output, commands, environment overrides, stderr and, in full mode, CPU worker requests.
These files contain transcripts and local paths; keep them private and redact shared evidence.
CPU runs require disabled GPU mode and CPU model allocation.
Vulkan runs require the matching `ggml_vulkan` index and Radeon name, selected `VulkanN` backend, GPU mode and model allocation.
If the runtime suppresses device diagnostics, obtain a build exposing those logs before measuring.
Treat any nonzero exit as an invalid comparison; inspect stderr, `failure.json` and any partial diagnostics, resolve the cause and rerun into a new directory.

### Interpret alignment ordering independently

Each full observation retains its private `evidence` with canonical membership, request segments, worker units, attribution input, final units and unaligned IDs.
The benchmark checks the original order and endpoints, partitions transcript units sequentially using the worker's normalization, and rejects missing or duplicate membership, invalid ranges and decreasing starts within a window.
It checks every earlier and later pair after the analysis clock stops. A later start strictly below an earlier start in a different recognition window sets `alignmentOrdering: FAIL` even if `performanceValidity: VALID`.
Equal starts and overlap alone do not trigger a failure. `NO_INVERSION_OBSERVED` makes no claim about acoustic accuracy.

Inspect `ordering.pairs` for one-based transcript positions, unit and window indices, intervening boundaries, original and padded bounds, overlap, containment and start decrease.
The full report's `ordering.trials` compares each observation with CPU-4 round 1 using transcript spans and window membership. Different transcript or segment text makes the comparison incomparable and leaves spans unmatched.
`ordering.configurations` gives measured distributions and signed differences from CPU-4. Smoke and warm-ups can fail ordering even if all measured rounds are clean; they never enter measured statistics.
Read the separate verdicts in `summary.txt` and `results.json`. Retain any failure from either role across handoffs and report incomplete checks separately.

`npm run test:tooling` exercises deterministic benchmark tests without models or hardware.
