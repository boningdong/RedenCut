# RedenCut Architecture Standards

## Design Principles

- Prefer systematic solutions over special-case patches. Fix shared causes where they arise; add exceptions only when the behavior genuinely differs.

## Process Boundaries

- Keep main-process code in [`src/main/`](../src/main/), preload code in [`src/preload/`](../src/preload/), cross-process contracts in [`src/shared/`](../src/shared/), and browser UI code in [`src/renderer/`](../src/renderer/).
- Main owns Node.js, Electron, filesystem, process, and operating-system access.
- Preload remains a narrow adapter that implements [`IElectronAPI`](../src/shared/ipc.types.ts) and exposes it through `contextBridge`.
- Renderer code uses browser APIs and the typed `window.electronAPI`; it must not import Electron, Node.js, main-process, or preload modules.
- Send only serializable data across IPC, and update the shared contract, preload implementation, and main handler together.

## State and Persisted Data

- Use Zustand stores in [`src/renderer/src/stores/`](../src/renderer/src/stores/) for renderer application state; do not introduce React context as a parallel application-state system.
- Treat [`ProjectFileSchema`](../src/shared/ProjectTypes.ts) as the source of truth for persisted project data and derive TypeScript types from its Zod schemas.
- Keep editing non-destructive: store timeline decisions as project metadata and never modify source audio.
- Persist source-relative redaction objects on their owning clip; never split a clip merely to redact text.
- Retain overlay identities independently of their effective union; clamp effects to visible clip bounds while preserving hidden trim metadata.
- Explicit splits partition overlay coverage into independent child objects; moving a clip preserves source coverage.
- Timeline selection identifies either a clip or an overlay; pointer previews are transient and completed edits share track snapshot undo/redo.
- Treat the managed package schema as the first published project format; do not add adapters for the retired unpublished path-identified shape.
- Main owns the active temporary or saved `.redencut` workspace, and renderer state uses path-free workspace and cache descriptors.
- Identify imported media with stable `AudioSourceId` values; never use filesystem paths as clip or transcript identities.
- Keep app-wide identity and project-extension values in [`src/shared/constants.ts`](../src/shared/constants.ts).
- Project format version 5 adds fixed bookmarks to the project and source-time bookmarks to their clips. Versions 2–4 open with no new bookmarks; legacy `markers` retain their separate saved representation.
- Project format version 6 adds optional per-clip Fade in and Fade out settings; versions 2–5 open without clip fades. Apply uses the existing track snapshot; settings drafts are renderer-only.
- Project format version 7 saves clip locks and optional group membership and names in the track snapshot. Versions 2–6 open with unlocked, ungrouped clips.
- Version 8 adds optional ordered clip delays in 48 kHz source frames, with positive frame counts and shared event identities and track scope for synchronized edits. Earlier projects open with no delays.
- Version 9 adds optional automatic origin, shared event ID and review state to clip redactions.
  Derive pending events from clip occurrences; inactive edits retain geometry but contribute no effective audio or transcript coverage.
  Scan independent routed source contributions locally in bounded PCM blocks before gain, mute or summation, preserving intentional delays, natural gaps and existing overlays.
- Use `ClipTime.ts` for mapping source landmarks and timeline positions. Inserted silence extends the editing timeline before redaction contraction; it consumes no source frames and does not advance fades. Delay previews remain transient until the entire affected track snapshot passes protection checks.
- Keep clip bookmark changes in the same history entry as their clip edits. Splits partition bookmark points, and trims discard excluded points rather than storing them as hidden clip data. Bookmark metadata does not participate in playback or export composition.

## Clip Editing

- Pure placement and trimming calculations belong to [`TimelinePlacement.ts`](../src/renderer/src/domain/TimelinePlacement.ts) and [`TimelineEdits.ts`](../src/renderer/src/domain/TimelineEdits.ts); pointer previews belong to [`UseClipInteraction.ts`](../src/renderer/src/components/Waveform/UseClipInteraction.ts).
- Commit structural clip edits through `TimelineStore.commitStructuralEdit` against the expected track snapshot. Reject stale previews; canceled and unchanged gestures add no history entry.
- Validate clip protection at timeline publication, after Insert shifts and Mix synchronization where applicable. If a protected clip would change, publish none of the edit. Explicit unlock and chronological Undo/Redo are the ways to restore editability. Linked Mix children stay read-only and cannot carry clip locks or group membership.
- External audio drop uses the shared exact-placement check in `AudioDropPlacement.ts`. Main owns file identity and duration and grants a single-use selection after release; the renderer owns editable viewport geometry. Revalidate placement with a reserved live draft before publishing managed media and apply the committed drop as one timeline history entry.
- macOS Finder drag events use the app-owned AppKit destination in `src/main/audio/import/native/AudioDrop.mm`. The destination reads only the current drag pasteboard and leaves ordinary input with Chromium. `npm run dev` builds the module on Apple Silicon; `npm run package:mac -- --dir` builds and verifies the signed module with the packaged Electron executable. The shared Linux build does not need AppKit or the native compiler.
- The project-local [`TimelineClipboardStore`](../src/renderer/src/stores/TimelineClipboardStore.ts) resets on project replacement. [`ClipClipboardActions`](../src/renderer/src/actions/ClipClipboardActions.ts) shares original audio sources while assigning independent clip and redaction identities to copies.
- Keep user-facing placement, trimming, selection, and shortcut behavior in the [editor interaction reference](key-mappings.md#clip-clipboard-and-selection).

## User Workspace Preferences

- Main owns `workspace-layout.json` under Electron's active `userData` directory; harness userData isolation applies before preference initialization.
- Validate workspace preferences with [`WorkspaceLayoutSchema`](../src/shared/workspaceLayout.types.ts) and expose only typed get/set operations through preload.
- Keep workspace preferences independent of project files, project revisions, and audio edit history.
- Renderer workspace state coordinates hydration and serialized saves through preload; late responses must not overwrite newer local layout choices.
- Workspace owns panel placement and sizing; keep feature panels mounted with stable keys and keep DOM reading order aligned with visual placement.
- Feature panels own their integrated toolbars and receive workspace drag controls through render slots; do not add a second workspace title bar above a feature toolbar.
- Persist completed layout actions only; transient drag/resize previews and window-size clamping remain local.
- Recover compatible stored fields without rewriting configuration during reads; surface recovery warnings and propagate filesystem failures.

## Application Localization

- Main owns `app-preferences.json` under the active Electron `userData` directory, initialized after harness isolation.
- Keep language preference (`system`, `en`, `zh-CN`) independent of workspace layout, project files, edit history, and speech recognition language.
- Main resolves the effective language and publishes committed revisioned snapshots through typed preload IPC; renderer uses Zustand and ignores stale responses.
- Bundle English and Simplified Chinese resources in `src/shared/i18n/`; keep the shared translator independent of Electron and Node.js.
- Use semantic translation keys and whole-message interpolation for application copy, including accessible labels and native dialog text.
- Retain stable business reasons and safe parameters in error/progress state; translate at presentation time so retained messages follow language changes.
- Changing language must not remount the editor, reset playback, restart jobs or alter project revisions.

## Logging and Diagnostics

- Main owns a bounded JSONL diagnostic log under Electron's logs path after harness isolation. Record low-volume, schema-allowlisted operation milestones and one terminal error event per reportable failure; never serialize exception messages, paths, transcript text, audio, project contents or credentials. Hash operation correlation IDs before writing. Keep up to five 4 MiB files for at most fourteen days, and let logging failures fall back without failing the user operation.
- Classify a failure at its terminal process boundary and expose only a stable public reason plus an opaque diagnostic ID over IPC. Preload and renderer allowlist those fields and translate the reason at render time. Cancellation and ordinary validation are not reportable failures. Domains own their diagnostic-code mapping; the generic log and report service do not interpret domain codes.
- AppLogger explicitly collects main-process info/warn/error and exception stacks as AppLogMessage records, separate from schema-allowlisted AppLogEvent milestones. Helper stderr is incrementally decoded and bounded; Python structured log envelopes preserve severity, while unstructured output defaults to info. Protocol stdout, binary streams, transcript results and audio data are never redirected into the logger. Redact common credentials and private paths before persistence, but free-text third-party logs cannot be guaranteed anonymous.
- App message writing is asynchronous: bound serialized records to 16 KiB, queued/in-flight data to 512 KiB with a 128 KiB warning/error reserve, and batch writes on 500 ms or 64 KiB boundaries. Retain at most five 4 MiB files for fourteen days; track drops, truncation and write failures. Shutdown flush has a two-second budget; crashes may lose pending batches.
- Diagnostics collects all retained event and message logs plus an environment/coverage/loss manifest into a main-owned immutable snapshot, including unrelated retained history when opened from a failure. Help and Settings share collection/inspection/save controls and work without a prior error. Main streams a ZIP into a secure same-directory temporary file and publishes it only after successful completion. Preview access is renderer-owner scoped, capped at two preparations/previews, expires after ten minutes, and uses leases to preserve in-flight save/inspection. The user inspects files before sharing; the application never uploads them. Missing history, invalid records and incomplete counters are disclosed.
## Settings and Resource Preparation

- Main owns theme IDs, speech feature preferences and onboarding disposition in app-preferences.json, alongside locale preferences.
- Main scans and installs the [v1 community theme format](themes/README.md) in `userData/themes`; theme identity and fallback base are preferences, and the installed catalog is derived from files. Preload exposes bounded file content and pane coordinates; AppKit source paths stay in main. Apply resolved tokens in the renderer while keeping the base color mode and project presentation metadata independent.
- Resolve the timeline track palette in the renderer using track order and existing project color metadata; standard waveform, clip and header colors agree without persisting theme values. Theme redaction variables affect appearance only. Theme file operation results have their own identity and display lifetime, independent of catalog and preference revisions.
- Settings and onboarding share the same renderer speech-resource components and main ResourceManager snapshots.
- ModelRegistry resolves the shared capability/model-ID/revision layout using `--models-path`, `REDENCUT_MODELS_PATH`, then the application default; packaged diarization resolves from Resources and packaged user models ignore development overrides. No implicit legacy-cache discovery occurs.
- ModelDownloader prepares immutable manifest revisions in staging with integrity checks and explicit cancellation/resumption; readiness follows load validation.
- Diarization is prepared through `setup:models` in development and bundled for release; application IPC never accepts HF credentials or downloads this model.
- CLI credentials are never included in model installations, release assets, project artifacts or ordinary inference workers.
- AppRuntimeLocator is the single executable-location boundary; development runtime availability does not certify packaged distribution.
- Non-bundled builds use DevelopmentEnvironmentChecker for read-only executable and Python import checks, exposed in ResourceManager snapshots.
- Model selection, preparation and cancellation reuse the latest environment result; first access and explicit resource refresh validate the environment. Per-group progress reflects active check keys, not unrelated resource operations.
- Developer installation is explicit through `npm run setup:runtime`; the app validates the result and blocks model preparation while required runtime checks fail.
- uv is only an environment-setup tool; an already usable runtime does not require uv for inference or model preparation.
- Bundled snapshots omit development setup. Development model status is independently validated and does not change native tool readiness; explicit refresh discovers external CLI installations.
- Explicit onboarding skip/close and completion persist independently of resources; dialog closure does not cancel preparation.
- Settings changes affect subsequent analysis tasks; started tasks retain their configuration snapshot.

## Audio Access and Caches

- Serve only validated cache artifacts through `redencut://cache/<audio-source-id>/pcm` and `/waveform/<level>`; do not expose arbitrary paths or direct renderer `file://` access.
- Require and forward bounded byte ranges, and preserve binary MIME and CORS headers when changing the custom protocol.
- Treat continuous Float32 PCM, binary waveform levels, and cache manifests as regenerable data; copied files under `media/` remain durable originals.
- Preview PCM range reads identify the active workspace. Main-owned render jobs use positional reads on validated cache artifacts and share staged cache repair with project preparation.
- Record a PCM SHA-256 when decoding. Verify it at render admission, rebuilding artifacts with missing or incorrect digests; keep playback range reads structural. Publish a repair only after the staged decode passes the original fingerprint and active job/workspace checks. Retain the previous cache until publication succeeds and restore it if the final guard or replacement fails.
- Resolve FFmpeg, FFprobe, and whisper.cpp binaries through [`src/main/runtime/AppRuntimeLocator.ts`](../src/main/runtime/AppRuntimeLocator.ts) so manifest validation, architecture checks, file integrity and actionable errors remain centralized. No system/Homebrew/npm fallback is permitted.

## Playback

- UI components depend on [`IAudioPlayer`](../src/shared/PlayerTypes.ts), not a concrete playback implementation.
- Waveform display scale is ephemeral view state, initially fitted to full original source peaks and independent of audio Gain/Volume; effect output waveforms use session-scoped prepared PCM peak caches, while Gain only multiplies drawing values.
- Auto Level analyzes the dry composed track (including Replace) in 100 ms RMS windows, then applies a smoothed, gated correction around its active-window median with a ±12 dB correction bound; it does not target a fixed integrated LUFS. Independently composed tracks retain independent references. Gating is amplitude-based, not speech recognition, and peak protection bounds samples rather than certified intersample peaks.
- Generate the processed waveform index during the final PCM write. Keep PCM streaming and retain only window statistics and bounded waveform levels in memory; do not rescan the completed PCM to build its waveform.
- Playback and waveform consumers share content-keyed preparation within a sender/workspace, with independent leases and cancellation. Gain, Volume and equivalent playback-mode labels do not invalidate identical sample composition. Retain at most two idle results within a 2 GiB budget; workspace teardown releases active and idle results.
- Export with Auto Level encodes the same prepared-PCM algorithm and applies manual Gain/Volume exactly once. Original media and legacy effect parameter serialization remain unchanged; legacy loudness-target/LRA fields no longer impose fixed-loudness processing.
- Waveform preparation reports measured completed/total frames in separate processing and waveform phases. Keep the previous waveform during replacement preparation and reject stale progress/completion after a track or workspace switch.
- Waveform UI depends on `WaveformDataProvider`; playback remains owned by the preview player through `IAudioPlayer`; storage and decoding must not leak into the renderer.
- Use [`WorkletAudioPlayer`](../src/renderer/src/audio/WorkletAudioPlayer.ts) with managed PCM providers; compressed WebCodecs chunking and media-element fallbacks are not supported playback paths.
- Push current track and clip state through `IAudioPlayer.setTracks` after timeline changes rather than reading renderer stores from shared playback contracts.
- Evaluate saved clip fades in the shared block mixer before track effects. Anchor fade phase to the owning clip's edges across redaction joins and Mix source substitutions; overlapping fades multiply. Prepared audio identity includes active envelopes.
- Keep one acknowledged queue per track. A Web Worker shares bounded source PCM pages by `AudioSourceId` within the player, mixes the frame plan, and refills each AudioWorklet directly. Represent muted ranges and output gaps as silence so every queue stays aligned with the output timeline.
- Keep PCM page size independent of playback block size. On seek, edit, or workspace replacement, silence the old graph before any asynchronous queue rebuild; reject stale reads and refill by generation.
- Build every cache and `AudioContext` at the project processing rate of 48 kHz.
- Target two buffered seconds and enforce a three-second hard maximum per active track.
- Keep the AudioWorklet processor alive for the player lifetime by returning `true` from `process()`.

## Export

- Export removes Redact intervals by default, independently of the interactive Preview toggle.
- Share interval eligibility and retained-overlap protection through [`RedactionTimeline.ts`](../src/shared/RedactionTimeline.ts); do not maintain a second export-specific skip policy.
- Contract retained clip positions and export progress by those intervals, preserving natural gaps and ordinary clip/track-mute duration.
- Reuse the shared preview block mixer for dry Auto Level input and edited export. Stream the final mix to FFmpeg for encoding, respecting backpressure; retain temporary PCM only for per-track effect preparation and the encoded publication artifact.
- Share overlay union/complement through `ClipRedactions.ts`; rendering subranges are ephemeral, never persisted clips.
- Export remains non-destructive; source audio and project clip positions do not change.

## Transcription

- Route speech-to-text through [`ITranscriber`](../src/shared/transcriber.types.ts); callers must not invoke a transcription engine directly.
- The current implementation is local whisper.cpp in [`src/main/speech/transcriber/whisper.ts`](../src/main/speech/transcriber/whisper.ts), reached through the main-process transcript IPC handler.
- Keep availability failures actionable and preserve progress delivery through the typed IPC contract.
- On Windows, the managed `whisper-cli` is the required CPU executable; optional `whisper-vulkan` uses device 0 when the system loader is present.
  The CLI can use CPU when no GPU is available; the adapter retries explicit Vulkan failures once on the independent CPU binary and preserves cancellation and input errors.
- SpeechAnalysisCoordinator runs transcription and Chinese/English alignment, with optional diarization based on snapshotted preferences.
  Windows alignment and diarization always use CPU, independent of the recognition backend.
  The portable interpreter registers its sibling `bin` directory for native DLL loading within the Python child process.
- New speech artifacts explicitly distinguish skipped-disabled diarization from completed results; existing v1 artifacts remain readable.
- Skipped analysis uses source-track presentation without fabricated speaker results; settings changes preserve existing analysis and user overrides.
- Analysis consumes provisioned resources and never implicitly downloads or authenticates.
- The managed runtime bundles the English `punkt_tab` tables used by both supported alignment languages. Python jobs use the runtime-owned `NLTK_DATA` directory; alignment checks it before transcription and rejects missing/invalid data without falling back to user caches or downloading.

The [transcript processing contract](transcript-processing.md) defines task selection, reruns, partial success, and transcript display behavior.

## Transcript Presentation and Editing

- Derive transcript occurrences from current clips and source acoustic boundaries; source, analysis revision, track, clip and text-unit identities must remain distinct.
- Recompute output-time relationships from timeline state after moves, splits, mute changes and undo/redo; never persist display overlap as project truth.
- Reuse analysis indices and bounded source-range membership only for source-derived data. Keep native text rendering identity separate from clip occurrence identity, and resolve seek, playback highlighting and editing against current committed occurrences.
- Keep acoustic selection resolution independent of the Continuous text / By speaker display mode and never infer source time from text pixel position.
- Apply canonical text edits to exact clip occurrences using `redactTranscriptRange` or `redactClipRanges`; ambiguous selections must not silently select a track or duplicate clip.
- Apply a legacy transcript selection spanning tracks through one batched redaction commit so a lock on one clip protects the whole edit.
- Derive text redaction coverage from clip overlays: full coverage strikes text, partial coverage is disclosed, and ordinary mute only dims it.
- Preserve coarse acoustic boundaries and disclose partial clipped units instead of inventing character timestamps.

## Speaker Presentation

- Speaker association membership is presentation metadata: cleanup and history restoration preserve immutable source bindings; stale person fields stay protected, and UI association candidates require current analysis.

- Reserve eight audio-track colors in [`trackColors.ts`](../src/shared/trackColors.ts), shared by import and renderer track creation.
- Resolve speaker colors by source, analysis revision, and speaker identity; do not replace speaker colors with track colors when multiple tracks exist.
- Anchor the first speaker for a track to its track color by default and allocate secondary colors outside the reserved palette with project-wide collision tracking.
- Store optional user-selected colors alongside speaker display-name overrides; old projects without colors retain valid defaults.
- Keep speaker visibility in renderer transcript state; filtering changes neither track audibility nor export content and clears the active transcript edit selection.
- Keep color popovers outside clipping workspace panels so resizing does not make the controls inaccessible.

## Product Evolution

- Introduce new extension points only through a separately approved design that preserves the process, data, and playback boundaries above.

## Whisper Model Selection

- Onboarding and Settings share the Whisper selector and revisioned resource snapshots; selected model IDs are persisted in `app-preferences.json` independently of projects.
- Small retains the `transcription-default` installation ID. Older or unsupported selections resolve to Small; installed alternatives remain available and are not removed on switching.
- Base preparation and readiness depend only on the selected Whisper and the fixed Chinese/English alignment models, never on every downloadable Whisper alternative.
- Selection does not download. Model-specific preparation accepts only manifest-listed transcription IDs; alignment and diarization retain their fixed models.
- Started analysis jobs retain their snapshotted model path. Subsequent jobs resolve the selected model; an uninstalled selected model does not silently use a different installed model.
- Whisper preparation checks its native CLI and FFmpeg independently of Python-based alignment/diarization; missing unrelated Python dependencies must not block a selected Whisper download. Runtime-blocked requests publish an actionable failure rather than silently returning unchanged state.

## Mix Source Replacement

- A Mix track owns optional `mixLink.stemTrackIds`; its clips own source-relative `sourceOverrides`, all inside the existing atomic tracks snapshot.
- Linked children are read-only backup recordings: their redactions and controls remain saved but do not affect routed audio; master controls, redactions and transitions apply to the effective composite.
- Shared source routing substitutes contributions within the existing frame render plan, preserving envelopes and editing/output time mapping. Child tracks never independently protect redactions or schedule audible contributions.
- Structural master edits synchronize child source coverage; unsupported or ambiguous edits fail atomically instead of breaking alignment. Association retains current timing and warns for previously edited recordings.
- Transcript source identity remains independent from master edit ownership. Replacement text uses source-track background color, while its redaction target is the exact master occurrence.
- Project writes retain track gain, normalization, links and overrides; earlier managed versions migrate explicitly, with no back-writing to older apps.
- New Mix link mutations accept at most six independent recordings; existing serialized projects remain readable.
- Replacement presentation is derived from linked count, selected source identities and available pixel width, never persisted as routing truth. Replacement captions share the top clip-label strip. Up to three selected sources show separate source-colored waveform rows filling the area below, including after processing completes. More than three selected sources retain the combined waveform of the actual processed Mix. These rows visualize routed source provenance, with master Gain applied; they are not a decomposition of nonlinear Mix effects. Prepared composite waveforms draw ordinary master intervals and replacements with more than three sources, using the shared CanvasWaveform renderer and output-time coordinates; and audio processing still applies to the actual complete Mix.
- Fit the complete localized replacement caption (dots and names for layered audio, dots and count for combined audio) using intrinsic widths. Fall back to the complete ordered dot row, then no caption, without changing the accessible label, hit target or waveform.

## Track Loudness Effects

- Track gain and typed Normalize settings are project metadata supported from version 4; source recordings are never overwritten.
- `TrackEffects.ts` owns parameter validation and the shared speech-leveling/loudness filter definition; resolve replacements and mix contributions before applying Normalize, then apply manual gain and volume once.
- Main owns prepared Float32 PCM and FFmpeg processes behind session-scoped leases; renderer requests use source IDs, track metadata and opaque handles, never file paths.
- Playback preparation uses the current render mode's exact composition; export uses the edited composition and the identical filter sequence. Prepared audio is regenerated after composition changes, not after post-effect gain or volume changes.
- Prepared PCM reads are bounded and active-session validated, with a lease-scoped port between main and the preview worker. Late results cannot attach to a replaced playback generation. Project closure and player disposal settle preparation and remove owned temporary artifacts.
- Auto Level follows the composed track’s active-level reference using streamed PCM preparation; it is not a fixed LUFS target or speaker separation. Manual positive gain or summing multiple tracks can exceed the per-effect peak ceiling.
- Level gestures and effect toggles use track snapshot history; UI checked/highlight state derives from saved effect state rather than separate booleans.

## Project Commands and Native Departure

The main process owns update eligibility, scheduling, tag validation, notes links and native staging.
The editor receives revisioned update snapshots and sends version-scoped actions; only native staging completion enables restart.
Explicit update restart and ordinary quit share the guarded application departure path.
Only an accepted explicit restart calls the updater's relaunch path.

- The project-name menu and native File menu route typed commands to the renderer's existing transition queue.
- Temporary media requires an explicit project destination even when the local draft is clean; derive departure protection from workspace kind and populated content as well as local edits.
- Native window close and application quit await the protected empty-session transition before teardown. Sender-owned close responses cannot authorize another window; duplicate requests share one decision.
- Keep project command and close-request types transient.

### Crash recovery

The renderer periodically submits committed drafts for dirty saved and populated temporary sessions through the project IPC boundary.
Main serializes capture against workspace changes and keeps recovery records and temporary workspaces under the active Electron userData directory.
Recovery uses the managed project schema and existing media references; the saved manifest digest and last known explicit save time are independent.
Restored sessions stay dirty through internal updates, which must preserve the explicit manifest until the user saves.
Retire the matching record only after successful publication or committed discard.
