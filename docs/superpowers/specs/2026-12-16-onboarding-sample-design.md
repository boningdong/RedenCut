# A localized first edit

[Issue #41](https://github.com/boningdong/RedenCut/issues/41) gives new users an editable conversation before they install speech models.

## Approaches

Separate mixed and multitrack starters would make users choose a workflow before seeing either.
The approved design keeps the existing sample and empty choices and demonstrates both workflows in one project.
The active interface language selects Mandarin or English without another prompt.

## Project

Link the mix to three synchronized speakers and open it with two independent, reversible edits.
Redact a filler or aside, then replace a later range with speaker B alone.
Include a brief interruption from C in the underlying audio so removing the replacement makes the difference audible.
Keep the original test fixtures intact and bundle no transcript.

## Acceptance

Open each language offline, inspect the links and edits, and verify that restoring the ranges brings back the original audio.
Users can save and reopen the project, generate transcripts with their own models, or start empty instead.
