import type { Clip, ClipRedaction } from '@shared/ProjectTypes'

const overlapIndexes = new WeakMap<
  NonNullable<Clip['redactions']>,
  { start: number; end: number; groups: Map<string, ClipRedaction[]> }
>()

export function redactionOverlapGroups(clip: Clip): ReadonlyMap<string, ClipRedaction[]> {
  const { redactions, sourceStart, sourceEnd } = clip
  if (!redactions?.length) return new Map()
  let index = overlapIndexes.get(redactions)
  if (!index || index.start !== sourceStart || index.end !== sourceEnd) {
    const groups = new Map<string, ClipRedaction[]>()
    let group: ClipRedaction[] = []
    let groupEnd = -Infinity
    for (const item of [...redactions].sort((a, b) => a.sourceStart - b.sourceStart)) {
      if (item.sourceEnd <= sourceStart || item.sourceStart >= sourceEnd) continue
      if (item.sourceStart >= groupEnd) {
        group = []
        groupEnd = item.sourceEnd
      } else {
        groupEnd = Math.max(groupEnd, item.sourceEnd)
      }
      group.push(item)
      groups.set(item.id, group)
    }
    index = { start: sourceStart, end: sourceEnd, groups }
    overlapIndexes.set(redactions, index)
  }
  return index.groups
}
