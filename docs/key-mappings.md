# Editor Interaction and Keyboard Reference

This document defines editor behavior, selection and focus rules, and keyboard mappings.
Use the sections below for the maintained interaction contract; architecture and state ownership live in the [architecture standards](architecture-standards.md).

- **Keyboard and focus:** [shortcuts](#editor-shortcuts), [native menus](#native-menu-routing), [focus rules](#focus-rules).
- **Audio editing:** [clips and clipboard](#clip-clipboard-and-selection), [audio toolbar](#audio-toolbar), [track levels](#track-levels-and-effects).
- **Clip fades:** [clip effects](#clip-effects).
- **Navigation:** [bookmarks](#bookmarks).
- **Workspace and projects:** [layout](#workspace-layout-controls), [settings and onboarding](#settings-and-onboarding-dialogs), [project commands](#project-menu-and-departure).
- **Speakers and recordings:** [speaker labels](#speaker-labels), [Mix replacement](#mix-source-replacement).

[`useKeyboardShortcuts.ts`](../src/renderer/src/hooks/useKeyboardShortcuts.ts) implements the editor-level keyboard mappings.
Update the relevant implementation and this document together whenever an interaction or its contextual behavior changes.

## Editor Shortcuts

| Key                                | Action                                     | Context and behavior                                                                                                                                                                                                                                                                             |
| ---------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Space                              | Play or pause                              | Requires an active player. In preview mode, playback skips redacted sections.                                                                                                                                                                                                                    |
| S                                  | Split at playhead                          | Requires an active player and exactly one selected clip; the playhead must be strictly inside that clip's output range.                                                                                                                                                                          |
| B                                  | Add timeline bookmark                      | Marks the current editing playhead in the active project, including after a seek from the read-only Transcript. |
| Command+B (macOS) or Control+B       | Add bookmarks to selected clips            | Marks each selected editable clip that contains the current editing playhead, in one undoable action. |
| M                                  | Mute clips or redact selection             | Applies the inverse of the primary clip’s mute state to all selected clips in one edit. Otherwise redacts a waveform range on the selected track. In canonical transcript text, creates overlays in the exact occurrence, asking for confirmation when acoustic boundaries expand the selection. |
| U                                  | Unmute clips                               | Unmutes all selected clips in one edit, or muted clips overlapping the waveform selection on its owning track; overlays are unchanged.                                                                                                                                                           |
| Delete or Backspace                | Remove selected object or redact selection | Removes a selected overlay to restore its audio; a selected clip is removed instead. With a range or transcript selection, creates clip-owned overlays.                                                                                                                                          |
| Escape                             | Cancel drag or clear selection             | Cancels an active overlay move or resize without an edit; otherwise clears waveform and timeline selection.                                                                                                                                                                                      |
| Left Arrow                         | Nudge backward                             | Seeks one second backward, clamped to zero.                                                                                                                                                                                                                                                      |
| Right Arrow                        | Nudge forward                              | Seeks one second forward, clamped to the player duration.                                                                                                                                                                                                                                        |
| Shift+Left Arrow                   | Nudge backward farther                     | Seeks five seconds backward, clamped to zero.                                                                                                                                                                                                                                                    |
| Shift+Right Arrow                  | Nudge forward farther                      | Seeks five seconds forward, clamped to the player duration.                                                                                                                                                                                                                                      |
| Command+S or Control+S             | Save project                               | Calls the save callback supplied by the application.                                                                                                                                                                                                                                             |
| Command+Z or Control+Z             | Undo                                       | Undoes the last timeline or saved person/association edit in chronological order.                                                                                                                                                                                                                |
| Command+Shift+Z or Control+Shift+Z | Redo                                       | Redoes the last undone timeline or person/association edit.                                                                                                                                                                                                                                      |

## Clip Clipboard and Selection

With focus in Audio, Command/Control+C copies selected clips, X cuts them, V pastes at the playhead on the selected track, and D duplicates after the selection.
The clip actions menu exposes the same commands.
Clipboard contents are local to the project and reset on project replacement; text inputs and transcript copy/paste retain their native behavior.
Copies share source audio but receive independent clip and redaction identities.
Shift-click toggles clips in the selection; dragging from blank lane space marquee-selects clips, with Shift adding to the selection.
Moving a selection preserves its time spacing and relative track positions; deleting clips leaves gaps.

Drag a clip onto another lane to preview the exact placement in a bordered frame; release commits one undoable edit, and Escape cancels.
The Snap magnet toggles alignment during ordinary clip moves, and its chevron opens the Snap targets menu.
Choose any combination of Clip edges, Bookmarks and Playhead; the menu stays open until dismissed.
Snap starts on with Clip edges, Bookmarks and Playhead enabled and resets with the editing session.
Turning Snap off retains the choices; clearing the last choice turns Snap off, and turning it on with no choices restores all three targets.
An alignment guide previews the nearest legal target within five screen pixels of either edge of a moving clip.
At equal distances, clip edges take priority over fixed or stationary clip bookmarks, then the editing playhead, including in Preview Mode.
Bookmarks on moving clips are excluded.
The Insert button places the selection at a seam and shifts following clips on affected destination tracks only, independently of Snap targets.
An invalid destination does not commit.
Drag clip edges to trim or reveal source audio without changing the source file or deleting hidden redactions.
Focused trim handles use Left/Right for 10 ms adjustments and Shift+Left/Right for 100 ms adjustments.

When external Finder audio drop is available, drag one local recording over an ordinary waveform lane to preview its full duration at the pointer's timeline position.
An overlapping drop is rejected without moving clips; the Snap and Insert buttons still apply only to in-app editing.
The right half of the Add Track row accepts a recording on a new track at 0:00; if zero was offscreen, leaving or canceling restores the previous horizontal view.
The left Add Track button opens the file picker, and Mix targets and other editor surfaces do not accept the external drop.

## Audio Toolbar

**Insert delay (I)** previews silence at the playhead inside or at either edge of a clip on the selected track.
The initial duration is 0.50 s; later previews reuse the last committed duration in this session.
Choose Selected track or All tracks, type or step the duration, then use Preview to listen.
Enter in the duration field or on the selected delay commits; Escape or Cancel discards.
Enter on other controls activates the focused control, and Delete or Backspace there cannot remove the delay or a background clip while the editor is open.
Mix children follow their master, ordinary grouping does not expand the edit, and locked material blocks the entire change.
Drag the left edge to keep the end fixed, the right edge to keep the start fixed, or the middle to keep the duration fixed.
Dragging an existing delay commits on release; select it for exact changes or Delete to close only the inserted time.
At overview scale hover a narrow mark for its duration and zoom in to edit it.

Zooming out stops when the full current timeline plus a fixed trailing margin fits in the viewport.
The margin is one third of the longest imported source duration: one hour of audio gets 20 minutes of blank time, initially 25% of the viewport.
Moving clips changes the timeline extent but does not enlarge this margin; reopening a project derives the same margin from its source metadata.
Reaching this overview returns the visible start to zero; additional trailing scroll space remains available for pointer-anchored zoom and dragging clips beyond the visible blank area.
The horizontal scrollbar stays at the bottom of the audio viewport while tracks scroll vertically; dragging it and horizontal trackpad gestures pan the same timeline.
Horizontal trackpad panning filters small vertical drift; deliberate vertical movement can switch directly to zoom without a pause or modifier.
In the floating controls at the lower right of the Audio timeline, **Jump to playhead** centers the current timeline playhead as far as the scroll limits allow, even when it is already visible or playback is paused.
**Follow playback** starts off and is independent of Transcript Follow; enabling it immediately reveals an offscreen playhead.
During playback, Audio stays still until the playhead leaves the inner viewport band, then pans to put it near the left edge of the band.
Pausing keeps Follow on without automatically panning.
Manually panning Audio or starting an editing drag turns Audio Follow off and briefly displays “Follow playback off”; zoom and Jump leave it on.
These buttons change only the horizontal view, using the ruler's editing time in Preview as well as ordinary playback.
Timeline zoom reaches up to 1,000 pixels per second independently of recording duration; exceptionally long timelines lower this ceiling to keep their full extent within browser layout limits.
Zoom keeps the pointer time anchored for wheel gestures and the viewport center anchored for toolbar buttons.
At close zoom, the ruler shows fractional-second labels and intermediate ticks, rendering only the visible range.

Drag directly on the time ruler to select an output-time range, even without an active track; a click without dragging still seeks.
Hovering the ruler shows a subdued purple dashed guide through every track.
The selected time range remains highlighted across the ruler and all tracks after release, with its owning track emphasized in its track color; Delete/Backspace or Redact applies clip-owned overlays to every intersecting clip on that track in one undoable edit, ignoring gaps and preserving clip positions.
Starting a ruler selection clears clip, overlay and transcript selection; Escape cancels an active drag or clears the selection.
The time range is independent of its optional target track: switching tracks updates the emphasis, and removing or deactivating the target retains the time range without track emphasis.
Click a track header to assign the existing range to that track; without a target, Redact/Delete are disabled and edit shortcuts do nothing.
Replacing the project clears the range.
Transcript selections show the same full-height time reference and emphasize their resolved acoustic range on the matching track; their occurrence-aware edit and boundary-confirmation rules remain unchanged.
Clicking a waveform clip selects its whole output-time range.
The audio toolbar exposes the same context-dependent split, mute/redact and delete actions as the corresponding keyboard shortcuts.
Canonical transcript selections use their own occurrence-aware editing and acoustic-boundary confirmation; audio toolbar edit actions are unavailable while that text selection is active.

Clip Mute, Track Mute and Solo control audibility only; muted speech dims and leaves simultaneous-speech presentation without a redaction strike-through.
Preview Mode is enabled by default; its toggle renders the edited output, removing eligible redacted sections and overlapping their enabled crossfade regions.
The waveform, clip positions, transcript seeks and editing shortcuts retain editing-time coordinates; the transport counter and total duration can show either Edit Time or the current playback mode’s output time.
Export uses the same edited render plan regardless of Preview; retained overlapping audio, ordinary track mute, and natural gaps follow the same eligibility rules.
An enabled crossfade with equal 30 ms adjacent source regions shortens output by an additional 30 ms while keeping clip positions unchanged.
`clip.redactions` stores independent source-relative overlays; `clip.muted` and `track.muted` are ordinary mute controls.
Click an overlay to select it, then Delete to restore its coverage; hold Option/Alt to select or drag the underlying clip through an overlay.
Drag the overlay body to move its range without changing duration, or either edge to preview its bounds, release to commit one undoable edit, or Escape to cancel.
Completing a pointer edge resize clears overlay selection and handle focus; clicking the overlay body still selects it for removal.
Focused overlay handles use Left/Right for 10 ms adjustments and Shift+Left/Right for 100 ms adjustments.
Overlays fill the clip height; hover highlights the overlay independently from its parent clip.
Overlapping overlays keep separate identities; the count button selects the next overlapping object and raises it above its peers.
At low zoom, narrow redactions appear as solid overview marks; hover a mark for its redaction count. Marks do not select or edit a redaction, so clicks and drags still act on the underlying timeline.
Zoom in to see the striped editing controls. A selected, focused, or actively edited redaction stays interactive, including when an overlap count button selects a redaction from an overview mark.
Option/Alt bypass is decided when the pointer gesture starts; pressing or releasing it during a drag does not change the target.
Moving a trimmed overlay translates its full stored range, preserving hidden metadata while constraining its visible portion to the clip.

New redactions start with a 30 ms equal-power crossfade; existing redactions without settings keep their previous behavior.
Right-click an overlay, or use Shift+F10/the context-menu key while it is focused, then choose Edit crossfade to open its floating editor.
The Edit crossfade entry leads to an editor containing enable, duration and curve controls; disabling preserves the chosen settings.
Remove redact restores that overlay’s audio coverage as one undoable edit.
The editor appears above the visible overlay when space permits, flips below or clamps inside the viewport, and closes when the anchor leaves view.
Idle and ordinarily selected overlays hide crossfade envelopes and handles; only crossfade editing exposes those controls.
Drag either crossfade handle to change both adjacent region widths together; release commits one undoable edit, and Escape cancels the active gesture.
Escape without an active gesture, Done, or an outside click returns to ordinary overlay selection.
Keyboard input inside the floating editor stays local, so Space, arrows and Delete cannot trigger background audio edits.

## Transport Counter

- The counter and total show one time basis at a time. Preview on selects Playback Time, and Preview off selects Edit Time. With Preview off, the two bases can show the same values.
- Click anywhere on the stacked E/P button, or focus it and press Enter or Space, to switch the display without changing Preview, playback, or the playhead. The filled letter marks the active basis.
- With playable audio, click the current time or focus it and press Enter or Space to edit it in place. The current value is selected and the total remains read-only.
- The field starts with the current playback position and identifies Playback Time when the counter is showing Edit Time.
- Enter seconds (`490` or `490s`), minutes and seconds (`8:10` or `62:30`), or hours, minutes and seconds (`1:02:30`), with up to three fractional digits on seconds. A leading `+` or `-` offsets the playback position at Return. Surrounding whitespace is ignored.
- Return seeks on the transport’s current playback clock and keeps the current play/pause state, except for normal playback ending at the duration. In Preview Mode, this is the edited output clock. The Audio timeline reveals an offscreen playhead at its editing-ruler position without changing zoom or Follow Playback.
- Invalid or out-of-range entries keep the field open and leave playback alone. Zero and the exact duration are valid. Escape discards the draft and restores counter focus, as does a successful Return; Tab or clicking away discards the draft and lets focus move normally. Editing keys stay in the field.

## Native Menu Routing

Main uses `before-input-event` to bypass Electron's default menu accelerators only for Command/Control+S and Command/Control+Z (including Shift+Z).
It leaves DOM key events intact; real text inputs keep native editing, while the transcript/editor renderer prevents the default action when handling project commands.
Other chords, composition events, and key releases restore normal menu shortcut handling.

## Focus Rules

- Do not intercept shortcuts while focus is in an `input` or `textarea`.
- While the language selector is focused, native keys (letters, arrows, Space, and Escape) stay within the selector; Command/Control project shortcuts retain their editor meanings.
- Preserve unmodified Space activation for native buttons, selects, and disclosure summaries; these controls must not toggle playback instead of their own action.
- Save, Undo, and Redo remain project commands while focus is in the read-only transcript surface; they prevent native DOM editing history.
- Other unmodified keys in content-editable elements remain local to that surface. Canonical transcript M, Delete, and Backspace share occurrence-aware editing and expansion confirmation; S does not split a stale waveform clip from transcript focus.
- Ignore shortcuts while an input-method composition is in progress.
- Plain B in the read-only Transcript adds a timeline bookmark, including after clicking timed text; it does not insert a character. Bookmark shortcuts stay out of real editable fields, menus, dialogs and selects, and ignore auto-repeat.
- While canonical text selection is active, document-level S, M, U, Delete, and Backspace must not reinterpret it as a waveform range after focus moves to another control.
- Clicking or dragging the waveform explicitly transfers keyboard focus to Audio and clears native/canonical text selection; S and M then operate on the selected waveform clip/range.
- Space remains available for play or pause while focus is in the transcript's content-editable surface.
- After handling Command or Control shortcuts, ignore other editor mappings while that modifier remains pressed.

## Workspace Layout Controls

- Tab reaches drag handles, the divider, and reset/retry controls in their visible order.
- Enter or Space activates a focused layout button without toggling audio playback.
- With the divider focused, Up and Down move the divider by five percentage points within the available panel limits.
- With the divider focused, Home minimizes the Transcript region and End maximizes it within the available panel limits.
- Escape cancels an active panel drag or divider resize without clearing the audio selection.
- Reorder content panels by dragging the six-dot handle into the vertically central area of the other content panel; the full destination panel highlights. Playback docks at the opposite top or bottom edge of the workspace.
- Panel drags activate after 16 pixels of movement. Targets span the full workspace width without horizontal dead zones. Original positions, destination top/bottom edges and space outside the workspace are cancellation zones; entering a valid target responds immediately without a dwell delay. Release commits the move with a short easing animation; reduced-motion preferences disable that animation. Clicking or briefly nudging a handle does not reorder panels.
- Command/Control shortcuts retain their editor meanings when focus is on a layout control and no pointer layout interaction is active.

## Speaker Labels

Click a speaker label to show or hide that speaker's transcript; this does not mute their audio.
The pencil button opens one anchored editor with basic information and person associations.
Edits are a draft until Save; Escape, Cancel, or a click outside discards the draft.
Inside an association editor, double-click a member name (or Enter/F2 while focused) to edit it inline.
Drag a person tag onto another to create an association named after the receiving tag; association tags filter all their members together.
Manage people presents associations as parent nodes and their people as children.
People with unavailable or outdated diarization bindings have read-only identity fields and cannot be newly selected for association in the UI; obsolete memberships can be removed, and healthy people in the same association remain editable.
Undo/Redo may restore historical association metadata without rebinding a person to a newer recognition result.
Keyboard input inside the editor stays local, including native text undo; saved edits participate in project Undo/Redo.

## Settings and Onboarding Dialogs

While a settings or onboarding dialog is open, keyboard input stays within the dialog and does not trigger background editor shortcuts.
Escape requests the same dismissal as Close. Pending startup or recovery keeps its dialog open until settled; failed cancellation remains visible. Skipping onboarding or closing Settings leaves downloads running.
Theme, language, feature preferences, and explicit onboarding completion/skip persist independently of project edits.
Sample and empty-project entry use the normal protected project transition flow.
The sample opens an offline English or Mandarin conversation based on the current UI language, with a Mix linked to three speakers.
Remove the redaction to restore the skipped speech or restore original Mix audio in the B-only replacement to hear the interruption.
Transcription is optional and uses the normal speech resources.
The [speech resource guide](speech-models-and-dependencies.md) owns model preparation and the distinction between CLI acquisition and in-app downloads.

## Mix Source Replacement

The monochrome hierarchy button at the start of the track control grid selects independent recordings to lock to that Mix.
Its connected branch lines represent the master and indented children; active background indicates an established link.
Linked child tracks are compact and read-only; their stored redactions and track controls are ignored while supplying replacement source audio.
Use the existing ruler range and target Mix, then Replace audio to open the anchored floating selector.
Choose one or more children and Apply, or restore original Mix audio; closing or Escape discards the draft.
Replacement is not Redact and never shortens time by itself; master Redact and crossfade continue to apply to the effective sound.
Time edits originate on Mix and synchronize child material; child redactions survive unlink, which returns affected replacement ranges to Mix after a warning.
The Mute and Solo header icons preserve their existing semantics and shortcuts; no new single-letter replacement shortcut is introduced.

Linked masters show an explicit Mix role, member count and expandable child hierarchy. Right-click a track header or press Shift+F10 while it is focused for Delete Track and collapse/expand commands; unlinking remains a separate management action. The visible × beside the track name also removes the track through the same removal flow, without activating it.
At most six independent tracks can be linked. Linked master rows are taller (108 px versus ordinary 92 px; linked children remain 44 px), with waveforms filling the available region below the clip label. Replacement captions share the top clip-label strip. One through three selected sources permanently show separate source-colored waveform rows filling the area below; four through six retain the compact actual processed Mix waveform with source-color dots and a count. This threshold uses selected sources, not the number of linked tracks. Processing completion and Auto Level must not replace them with a single master-colored waveform. These source rows identify routed material; Auto Level still affects the audible complete Mix.
When space permits, replacement labels show colored dots with source names for up to three sources, or dots and a count for four or more.
Narrow replacements show only the complete set of dots; if even those cannot fit, the caption disappears.
The tooltip still identifies all sources and clicking the replacement selects its visible interval.
The floating selector provides numeric start/end bounds and reports mixed settings without preselecting their union; applying explicitly chosen sources replaces the whole selected interval.
Applied-replacement edge handles adjust its audio coverage; Left/Right changes an edge by 10 ms, Shift by 100 ms, and Escape cancels a drag.
The persistent replacement entry reveals the selected Mix range before opening its floating editor.

Selecting a linked Mix interval does not open its source editor. Ordinary range selections have no resize grips; selecting an applied replacement reveals grips that resize that replacement while preserving its sources (one undo per drag). Use Edit replacement or the context menu to open its editor. Narrow intervals use an icon shortcut. The source editor stays outside the master lane, preferring the space above it; displayed bounds use two decimal places without rounding unchanged audio boundaries.

## Context Menus

Right-click selected transcript text for Redact selection or Copy text; redaction keeps the existing occurrence and acoustic-boundary confirmation rules.
Right-click redacted speech to remove its owning overlay; overlapping overlays are listed by their visible timeline intervals so the user can choose one explicitly.
Removing an overlay restores its entire coverage, which can extend beyond the clicked word; it does not change ordinary clip mute.

Right-click a clip for Split at playhead, Clip effects, Mute/Unmute, Copy, Cut, Duplicate, Paste at playhead and Delete.
The clip menu also offers Lock/Unlock and, when applicable, Group Clips, Rename Group and Ungroup.
A timeline range also exposes Redact selected range on an intersecting clip in its target track; it applies to the range across that track’s intersecting clips, preserving gaps.
Opening and dismissing a clip context menu preserves the prior edit selection. Choosing a clip command targets the clicked clip, retaining multi-selection when that clip was already selected.
Right-clicking a blank lane offers Paste at playhead without discarding the existing selection; choosing Paste targets that lane.
Opening a context menu never seeks the playhead.
A primary click outside the clip, blank-lane or ruler context menu dismisses it and any submenu, returning focus to where it was before the menu opened without seeking, changing the edit selection or activating the control underneath.
The next click interacts with the editor normally, including the usual focus behavior.
Split requires one selected clip and a playhead strictly inside its bounds.

Command menus show icons, labels and assigned platform shortcuts. Down and Up open at the first and last enabled item respectively. Pressing another menu trigger switches menus in one click; an outside editor press only dismisses the menu.
Arrow keys move between enabled commands, Home/End select the first/last enabled command, Enter or Space activates it, and Escape dismisses and restores focus.
Menus close on outside pointer interaction, viewport scrolling or resizing; keyboard input inside them cannot trigger background editor commands.

## Clip Groups and Locks

Select clips with Shift or the timeline marquee and choose **Group clips**. Drag any member’s waveform to move the whole group while keeping its time and track offsets. When you drag a selected clip, its current selection moves too, including the other members of every group in that selection. Clicks, trims and other clip edits use the ordinary selection or the individual target.

The lower-left link icon, optional group name and lock icon are status indicators. Use the clip context menu to name, rename or ungroup a group or to lock or unlock a clip. In the Audio toolbar, the button immediately after `fx` locks the selected editable clips, or unlocks them if all are already locked. With no editable clip selection the button is disabled. The on-clip `fx` button stays at the upper right.

Lock protects clip position, boundaries, redactions, effects, clip mute, clip bookmarks, group metadata and deletion. A lock also stops an Insert shift if it would move a protected clip. The entire action is rejected when any protected clip would change, including timeline and transcript ranges. A locked group member prevents the whole drag but does not prevent an unrelated edit to another member. Fixed timeline bookmarks and track-level mixer settings remain available.

Group and lock edits follow project Undo/Redo and survive saving and reopening. Pasted and duplicated clips start unlocked and ungrouped. A Mix child remains read-only; unlock and ungroup clips on an independent track before linking it as a child.

## Find long pauses and Edits

Open **Find long pauses** in Audio to scan the entire episode or the selected timeline area.
Switching scope keeps the range visible.
The scanner looks for complete interior pauses shared across tracks, using 10 ms windows and a −60 dBFS peak threshold.
Quieter signals can be treated as silence, and background noise above that threshold can prevent detection.
Intentional delays, gaps and existing redactions are excluded.
Compare the first example, then use **Scan & apply** to shorten all matches in one undoable action.

**Edits** beside Bookmarks lists pending automatic events in time order.
Select a row to reveal its region; use the row, a wide selected region or its context menu to toggle, approve or remove the event.
Active events use teal stripes and affect Preview and export immediately.
Inactive events are dashed and retain the original audio.
Approval activates the event and returns it to ordinary redaction styling; committing a move or resize also approves it.
The two bulk actions affect pending events only.
Escape dismisses the panel.

## Bookmarks

The ruler, clip and blank-lane context menus offer **Add timeline bookmark** and, when clips are selected, **Add bookmark(s) to selected clips**. Both read the editing playhead and keep the existing selection; the context-click position and clip do not change the target. The clip command is disabled when no selected editable clip contains the playhead.

Click a ruler bookmark, a Transcript anchor or gutter entry, or a row in the **Bookmarks** manager to seek. The manager opens next to **Preview Mode** in the transport. Right-click a bookmark, or use Shift+F10/the context-menu key while it is focused, to edit or remove it without seeking. Save commits the bookmark color, label and description together; either text field can be cleared. Cancel or Escape dismisses the editor without changing the bookmark.

Use the separate × on a manager row to remove that bookmark without seeking. The same Undo command restores it. The other surfaces retain their context-menu removal.

Timeline bookmarks keep fixed editing times. Clip bookmarks follow clip movement, belong to the right clip at a split seam, and disappear if their clip is deleted or their source position is trimmed away. Undo restores the bookmarks and the clip edit together; extending later does not restore removed bookmarks. Clipboard copies and duplicates have independent clip bookmarks.

## Clip Effects

The Audio toolbar places **Clip effects** (`fx`) between clip actions and the lock control, and targets exactly one selected editable clip. The clip context submenu targets the clicked clip. A clip with an enabled effect also has an `fx` badge that opens its configured effects. Leading icons identify the effects and trailing checkmarks show which are enabled.

Choose **Fade in** or **Fade out** to open settings just above the clip. The Enabled switch controls whether duration and curve are editable. Draft changes update the waveform; Apply commits one undoable edit. Cancel, Escape, or a click outside discards the draft, and input inside settings stays local. Disabling a configured fade preserves its duration and curve. Playback and export use the saved settings.

Moving keeps both effects. Trimming reanchors a fade to its new clip edge and limits its effective duration without overwriting the requested value. Splitting keeps Fade in on the left and Fade out on the right; the new seam receives no new fade.

## Track Levels and Effects

The track header uses a six-column grid with 26 px control rows: Sync, Mute, Solo and a three-column Volume control above three-column Effects and Gain controls.
Volume and Gain use transparent A2 surfaces, setting indicators and hover/focus feedback.
Click a level region to open its anchored editor; a completed slider gesture commits one undo item, while Escape or an outside click discards an uncommitted slider gesture. Gain also accepts a numeric dB entry: Enter or blur commits a valid value once, invalid or out-of-range input reverts, and Escape cancels the numeric draft.
Gain is a post-effect adjustment in dB; Volume retains the output percentage control.
The speech-leveling effect is labeled Auto Level in English and 人声均衡 in Simplified Chinese.
Effects shows an icon and dropdown arrow; any enabled effect highlights the trigger, and the Auto Level menu row toggles the effect and shows its state with a trailing checkmark.
Auto Level balances speech levels on the composed track, including replacement audio; disabling it preserves settings and source recordings.
It follows the track's own active-level reference rather than raising the entire program to a fixed LUFS target; manual Gain remains a separate post-effect adjustment.
During preparation, the waveform status distinguishes audio processing from waveform generation and shows measured progress when available; the previous waveform remains visible until the new result is ready.
Playback preparation announces its pending state in the transport; processing errors surface through the existing player error path.

Volume and Gain sliders audition their current value during a drag without saving each movement.
Release commits one undoable edit; Escape, pointer cancellation, or closing an unfinished slider edit restores the saved track levels.

Track context menus provide **Fit waveform** (fit the current waveform, including Gain, to 85% of its available height) and **Reset waveform zoom** (unity display scale). These change view state only and do not create edit history. Volume does not change waveform amplitude.

## Project menu and departure

The project name opens New Project, Open Project, Save, Save As and Close Project.
The native File menu invokes the same commands, with Cmd/Ctrl+N, Cmd/Ctrl+O, Cmd/Ctrl+S, Cmd/Ctrl+Shift+S and Cmd/Ctrl+W respectively.
Save status appears beside the project name; use its menu or Cmd/Ctrl+S to save.
Close Project returns to an empty editor without quitting.

In the signed macOS release, **RedenCut → Check for Updates…** opens update feedback.
Escape or Later dismisses the notice; an available update remains immediately before Export.
After active gestures, dialogs and menus, Escape closes the notice without clearing the editor selection.
Focus inside the notice returns to the enabled update button.
Restart to update and ordinary Quit both check for unsaved changes.
An accepted restart brings the updated editor to the foreground without a Dock click.
Cancel keeps the downloaded update ready, while an accepted ordinary Quit installs it without reopening.
Temporary workspaces show Not saved as a project. Populated temporary workspaces and dirty saved projects require Save/Discard/Cancel before New, Open, Close or application departure. Cancelling the save destination or a failed transition retains the editor. Modal workflows must finish or close before project commands run.
Native window close and Quit wait for the protected transition before releasing the window or application resources; repeated requests share one pending decision.

After an unexpected exit, the native recovery question defaults to Restore Changes.
Escape or Not Now keeps the recovery copy for another launch.
Discard Changes… requires confirmation; Cancel or Escape returns to the recovery question.
Keyboard input stays in the native prompt and restored work remains unsaved until Save or Save As.

Track Name, Mute and Solo edits share chronological Undo/Redo with timeline and level edits. Reopening the rename field reads the current restored name. Marquee selection excludes read-only linked children. Saving unchanged Mix membership closes without an error.
The focused timeline scrollbar pans to the start with Home and the end with End, handles its arrow keys and retains unrelated project shortcuts, including Save and Undo/Redo.
Export is a modal dialog: keyboard input cannot edit the background, Escape follows the export cancellation flow, and closing restores focus to the opening Export button when it is still available.
