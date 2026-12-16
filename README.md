<p align="center">
  <img src="src/assets/icons/designs/vaporwave-dark-pink-cyan-1024.png" alt="RedenCut icon" width="120" height="120" />
</p>

<h1 align="center">RedenCut</h1>

<p align="center">
  <strong>Edit your podcast like a document.</strong><br />
  RedenCut is a free, open-source AI-powered podcast editor that runs locally on your Mac.
</p>

<p align="center">
  <a href="https://github.com/boningdong/RedenCut/releases/latest">Download for Mac (Apple Silicon)</a> ·
  <a href="#your-first-edit">Your first edit</a> ·
  <a href="https://github.com/boningdong/RedenCut/issues">Report an issue</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

## Cut words from the transcript

Select the words you want to cut, right-click, and choose **Redact selection**.
Click **Play** in Preview Mode to hear the conversation skip straight over them.

![Selecting a phrase, choosing Redact selection, and playing back the edit as the playhead skips the cut](docs/images/en/transcript-editing.gif)

## Fine-tune cuts on the waveform

Cut off the start of a word? Drag the edge of the shaded region to bring it back.
RedenCut automatically adds a crossfade to smooth the transition.
To adjust its length, zoom in, right-click the shaded region, choose **Edit crossfade**, and drag either handle.

![Dragging the edge of an existing cut, zooming in, and extending the crossfade](docs/images/en/track-redaction.gif)

## Switch between linked recordings

Link your mic recordings to the mix so they move and split together.
If one mic picks up a cough, use just the other two for that passage.

![Moving and splitting linked tracks, then replacing one passage with audio from two mics](docs/images/en/linked-recordings.gif)

## More highlights

- **Find a speaker.** Name speakers and filter the transcript to follow one person’s part in the conversation.
- **Mix multiple tracks.** Arrange clips, adjust track volume, or use Auto Level to balance voices.
- **Bring Git version control to audio editing.** RedenCut saves transcripts and edits as readable text, so you and your teammates can compare changes, restore earlier cuts, and pick up where someone else left off.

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
