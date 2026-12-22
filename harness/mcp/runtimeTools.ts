import { z } from 'zod'
import { recoveryAction } from '../runtime/RecoveryDesktop'
import { HarnessDialogRequestSchema } from '../../src/shared/harnessDialog.types'
import { HarnessAudioDragSchema } from '../runtime/AudioDropMailbox'
import { HarnessThemeDragSchema } from '../runtime/ThemeDrag'

export const generationSchema = z.object({
  runId: z.string().min(1),
  generation: z.number().int().positive(),
})
const empty = z.object({}).strict()
export const recoveryTool = {
  name: 'redencut_recovery',
  schema: generationSchema.extend({ action: recoveryAction }).strict(),
  readOnly: false,
  description:
    'Crash the owned disposable Electron process or capture, click or send a key to its native project dialog. Use desktop PNG coordinates. After dismissal take a fresh full browser_snapshot.',
}
const close = generationSchema.extend({ discardUnsaved: z.boolean().optional() }).strict()

export const audioDragTool = {
  name: 'redencut_audio_drag',
  schema: generationSchema.extend({ action: HarnessAudioDragSchema }).strict(),
  readOnly: false,
  description:
    'Drive a test-owned file drag through the real editor and managed audio import. After a full snapshot, begin with an allowlisted fixture and viewport CSS point, then move, release, leave or cancel separately. Take evidence while held before release. A dispatch receipt does not assert a successful drop.',
}

export const themeDragTool = {
  name: 'redencut_theme_drag',
  schema: generationSchema.extend({ action: HarnessThemeDragSchema }).strict(),
  readOnly: false,
  description:
    'Send an allowlisted external theme file drag through the product UI. After a full snapshot, begin with compatibility or mixed and viewport CSS coordinates; move, release or cancel separately. Observe the overlay and installation in the UI; a delivery receipt does not prove success.',
}

export const runtimeTools = [
  {
    name: 'redencut_prepare_dialog',
    schema: z.object({ ...generationSchema.shape, request: HarnessDialogRequestSchema }).strict(),
    readOnly: false,
    description:
      'Prepare one native-dialog reply before clicking the real UI. request has purpose import-audio with selection {type:file,filename} from e2e/fixtures/audio, save-project/open-project with selection {type:project,name}, export-audio with selection {type:export,filename,format}, or diagnostic-report with selection {type:report,filename} ending in .zip. {type:cancel} is available for each purpose. Destinations stay within this run. Never replaces a pending reply. Restart clears pending replies. No arbitrary filesystem paths.',
  },
  {
    name: 'redencut_start',
    schema: empty,
    readOnly: false,
    description:
      'Start one isolated RedenCut run from the current built application. Does not install dependencies or build implicitly. Returns runId and generation. Take browser_snapshot before UI actions. Prepare import/open/save/export dialog replies with redencut_prepare_dialog before clicking. Dirty-project confirmation requires the crash recovery mode.',
  },
  {
    name: 'redencut_status',
    schema: empty,
    readOnly: true,
    description:
      'Read lifecycle state, current identity, startup stage and last failure without accessing the page. Available during transitions and after errors. Also reports surviving orphaned runs with verified process identities; detection is read-only and recovery is manual.',
  },
  {
    name: 'redencut_restart',
    schema: close.extend({ rebuild: z.boolean().optional() }).strict(),
    readOnly: false,
    description:
      'Restart the identified run, optionally rebuilding first. Requires settled work and no unsaved edits unless discardUnsaved is explicitly true. Invalidates all UI references; take a fresh snapshot with the returned generation. A failed build is not silently replaced by an older build.',
  },
  {
    name: 'redencut_stop',
    schema: close,
    readOnly: false,
    description:
      'Close the identified application, flush evidence and preserve run files. Requires settled work and saved edits or explicit discardUnsaved. Does not affect ordinary RedenCut instances.',
  },
  {
    name: 'redencut_read_diagnostics',
    schema: generationSchema.strict(),
    readOnly: true,
    description:
      'Read fixed Main isolation/lock and renderer readiness/dirty/busy observations for the current generation. No code evaluation or state mutation is exposed.',
  },
  {
    name: 'redencut_list_artifacts',
    schema: empty,
    readOnly: true,
    description:
      'List the current run manifest, logs, screenshots and traces. Returns paths and sizes, never the profile/project directory contents. Evidence remains after application stop.',
  },
] as const

export const allowedUiTools = new Set([
  'browser_snapshot',
  'browser_click',
  'browser_drag',
  'browser_hover',
  'browser_type',
  'browser_press_key',
  'browser_fill_form',
  'browser_select_option',
  'browser_take_screenshot',
  'browser_console_messages',
  'browser_network_requests',
  'browser_find',
  'browser_resize',
  'browser_mouse_move_xy',
  'browser_mouse_click_xy',
  'browser_mouse_drag_xy',
  'browser_mouse_down',
  'browser_mouse_up',
  'browser_mouse_wheel',
])
