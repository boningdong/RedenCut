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

## Recording notes

The English dialogue was synthesized locally using Kokoro v1.0 with `af_heart`, `am_michael` and `bf_emma` as speakers A, B and C.
The owner supplied the Mandarin conversation from an online speech generator whose name and redistribution terms are unknown.

The bundled FLACs losslessly encode the original 48 kHz mono signed 16-bit PCM recordings.
On opening, managed FFmpeg restores the selected language’s four WAVs with `-map_metadata -1 -c:a pcm_s16le -bitexact` to preserve the original header and samples.
For English, the interruption repeats C’s “The ferry?” (10.77–12.10 seconds) at 28.95 seconds.
For Mandarin, it repeats C’s “我觉得都行” (12.40–14.14 seconds) at 29.84 seconds.
Both inserts use 75% amplitude and 15 ms edge fades.
Sum A, B and the updated C sample for sample to reproduce the corresponding mix.

## Acceptance

Open each language offline, inspect the links and edits, and verify that restoring the ranges brings back the original audio.
Users can save and reopen the project, generate transcripts with their own models, or start empty instead.
