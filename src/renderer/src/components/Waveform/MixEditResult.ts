import type { ClipEditBlockReason } from '../../stores/TimelineStore'

export type MixEditResult = boolean | ClipEditBlockReason

/** Give the dialog the lock reason without also announcing it in the workspace. */
export function runMixDialogEdit(
  edit: (onBlocked: (reason: ClipEditBlockReason) => void) => boolean,
): MixEditResult {
  let blocked: ClipEditBlockReason | undefined
  const applied = edit((reason) => {
    blocked = reason
  })
  return blocked ?? applied
}
