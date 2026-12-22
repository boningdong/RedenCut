export const rate = 48_000
export const seed = 43
const blockFrames = 2 * rate
const blocksPerClip = 6

export function episodeSchedule(clipCount = 320) {
  let inserted = 0
  let removed = 0
  const blocks = Array.from({ length: clipCount * blocksPerClip }, (_, index) => {
    const sourceFrame = index * blockFrames
    const bakedFrame = sourceFrame + inserted
    const clipIds = ['host-long', `guest-${Math.floor(index / blocksPerClip)}`]
    const cutFrames = index % 4 === 0 ? rate / 4 : rate / 64
    const delayFrames = index % 5 === 0 ? rate / 2 : rate / 32
    const cutOffset = rate / 2
    const delayOffset = rate * 1.5
    removed += cutFrames
    inserted += delayFrames
    return {
      index,
      sourceFrame,
      bakedFrame,
      clipIds,
      redaction: {
        sourceFrame: sourceFrame + cutOffset,
        bakedFrame: bakedFrame + cutOffset,
        frames: cutFrames,
        ordinary: index % 60 === 0,
      },
      delay: {
        id: `delay-${index}`,
        sourceFrame: sourceFrame + delayOffset,
        bakedFrame: bakedFrame + delayOffset,
        exportFrame: bakedFrame + delayOffset - removed,
        frames: delayFrames,
      },
    }
  })
  const sourceFrames = blocks.length * blockFrames
  const guestClips = Array.from({ length: clipCount }, (_, i) => {
    const first = blocks[i * blocksPerClip]
    const next = blocks[(i + 1) * blocksPerClip]
    const gap = rate / 8
    return {
      id: first.clipIds[1],
      sourceStartFrame: first.sourceFrame,
      bakedStartFrame: first.bakedFrame,
      sourceEndFrame: (next?.sourceFrame ?? sourceFrames) - gap,
      bakedEndFrame: (next?.bakedFrame ?? sourceFrames + inserted) - gap,
    }
  })
  const ordinaryCuts = blocks.reduce(
    (sum, b) => sum + (b.redaction.ordinary ? b.redaction.frames : 0),
    0,
  )
  return {
    version: 1,
    seed,
    rate,
    blockFrames,
    sourceFrames,
    bakedFrames: sourceFrames + inserted,
    ordinaryExportFrames: sourceFrames - ordinaryCuts,
    denseExportFrames: sourceFrames + inserted - removed,
    blocks,
    guestClips,
  }
}

export type Schedule = ReturnType<typeof episodeSchedule>
