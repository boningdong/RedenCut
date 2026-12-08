# Community color themes

In RedenCut, open **Settings → Theme**. Drop `.theme.json` files anywhere in the Theme pane, or click **Open Themes Folder**, place the files there, and click **Refresh**. The folder sits next to your app preferences (`~/Library/Application Support/RedenCut/themes/` on macOS). RedenCut checks it at startup and on Refresh. Installing makes a preview available; click the card to apply and save it.

## Make a theme

Copy [Radio Night](examples/radio-night.theme.json) or [Pencil Note](examples/pencil-note.theme.json) and edit it in a text editor. The [v1 JSON Schema](theme-v1.schema.json) describes the file.

- `version`: `1`.
- `id`: A stable ID using 1–64 lowercase ASCII letters, digits or hyphens, starting with a letter or digit. Use a distinct ID when sharing. Built-in IDs are reserved, and duplicate IDs are rejected even if the filenames differ.
- `name`: The card's display name, 1–80 characters and not blank.
- `base`: `dark` or `light`. This determines the group and what RedenCut inherits.
- `colors`: The overrides below as opaque `#RRGGBB` values. Omit roles you want to inherit or use `{}` for no overrides.
- `trackColors` (optional): Exactly eight ordered `#RRGGBB` values. Default-colored tracks use the slot for their timeline position: track 9 repeats the first slot. When this is omitted, the existing default palette and its older aliases apply. Saved non-default track colors are always kept.

| Key              | Role                                                 |
| ---------------- | ---------------------------------------------------- |
| `workspace`      | Main window background                               |
| `panel`          | Transcript, timeline and other panel surfaces        |
| `raised`         | Menus, raised controls and other elevated surfaces   |
| `main-text`      | Main transcript and interface text                   |
| `secondary-text` | Supporting text and labels                           |
| `border`         | Separators and outlines                              |
| `accent`         | Focus, selection and highlighted controls            |
| `waveform`       | Legacy key accepted for compatibility; normal clip waveforms use their track color |
| `playhead`       | Timeline playhead                                    |
| `redaction`      | Optional ink and tint for redaction stripes, overview and interaction |

Related states such as muted text and accent tints follow their configured role. Warning and deletion inherit from the base, as does redaction when it is omitted. Theme colors affect presentation only; saved track colors and speaker and Mix source identities stay in the project.

## Update and troubleshoot

Edit an installed file in the Themes Folder and click **Refresh**. If its ID stays the same, an active theme stays selected and its new colors apply. If its file is missing or invalid, RedenCut switches to the built-in Dark or Light preset that matches its base and explains why. Fixing or reinstalling a theme makes it available again; select the card to reapply it.

Only top-level regular files ending in `.theme.json` and up to 32 KiB are loaded. Unknown color roles, bad hex values and unsupported versions are shown by file without blocking other valid themes. Drops copy valid files into the folder as `<id>.theme.json` and never overwrite an installed file. Low contrast warnings identify the foreground and background; a warned theme is still selectable.

Results appear under the Theme instructions. Open **Show file details** when more diagnostics are available. The latest result dismisses ten seconds after it appears; **Refresh** runs another check.
