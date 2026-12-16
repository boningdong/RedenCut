<p align="center">
  <img src="src/assets/icons/designs/vaporwave-dark-pink-cyan-1024.png" alt="RedenCut icon" width="120" height="120" />
</p>

<h1 align="center">RedenCut</h1>

<p align="center">
  <strong>Edit your podcast like a document.</strong><br />
  RedenCut is a free, open-source podcast editor that runs locally on your Mac.
</p>

<p align="center">
  <a href="https://github.com/boningdong/RedenCut/releases/latest">Download for Mac (Apple Silicon)</a> ·
  <a href="#your-first-edit">Your first edit</a> ·
  <a href="https://github.com/boningdong/RedenCut/issues">Report an issue</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

## Cut words from the transcript

Recorded three takes of the same intro?
Select the first two in the transcript and press **Delete** to cut the corresponding audio.

![Selecting words in the transcript to cut the corresponding audio](docs/images/en/transcript-editing.gif)

## Fine-tune cuts on the waveform

Cut a cough or shorten a long pause, even if it doesn’t appear in the transcript.
Drag the edges of the cut and listen back to get the timing right.

![Adjusting the start and end of a cut on the waveform](docs/images/en/track-redaction.gif)

## Switch between linked recordings

If someone coughs over your guest’s answer, link the individual mic recordings to the mix.
Use just the guest’s mic for that sentence without shifting the rest of the conversation.

![Replacing part of the mix with audio from a linked recording](docs/images/en/linked-recordings.gif)

## More highlights

- **Find a speaker.** Name speakers and filter the transcript to follow one person’s part in the conversation.
- **Mix multiple tracks.** Arrange clips, adjust track volume, or use Auto Level to balance voices.
- **Save and share.** Copy your `.redencut` project to share recordings, transcripts, and edits together.

### Privacy

Transcription, speaker detection, editing, and export run on your Mac.
You need an internet connection to download speech models, but you can transcribe offline after setup.

## Your first edit

1. Create a project and import your recordings.
2. Download speech models in **Settings → Models & dependencies**, then transcribe one or all tracks in English or Chinese.
3. Select unwanted words, press **Delete**, and press **Space** to hear the edit.
4. Save the project and export your finished mix.

You can edit waveforms and arrange tracks without downloading speech models.
See [editing shortcuts](docs/key-mappings.md) and [how to update RedenCut](docs/updating.md).

### Supported audio formats

| Operation | Formats                             |
| --------- | ----------------------------------- |
| Import    | WAV, MP3, FLAC, AAC, M4A, OGG, AIFF |
| Export    | MP3, WAV, FLAC, AAC                 |

## Contributing

RedenCut is currently maintained primarily by its main author.

Please email the author before starting so we can agree on the scope.
We’re not accepting large pull requests at this time.
See the [development guide](docs/development.md) for setup, commands, and technical references.

## Help and feedback

Feature requests and bug reports are welcome through [Issues](https://github.com/boningdong/RedenCut/issues).
See [reporting a problem](docs/reporting-problems.md) for how to describe a bug and collect optional diagnostic logs.

## Acknowledgments

RedenCut is built on Electron, React, FFmpeg, whisper.cpp, WhisperX, pyannote.audio, and the models listed in the speech manifest.
Their respective licenses and model access conditions apply independently.

## License

RedenCut original project code is licensed under the **Apache License 2.0 (Apache-2.0)**.
See [LICENSE](LICENSE) for the full license text.
Third-party dependencies and models remain subject to their respective licenses and access conditions.
