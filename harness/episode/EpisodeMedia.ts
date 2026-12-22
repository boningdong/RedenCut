import { createHash } from 'node:crypto'
import { mkdirSync, openSync, closeSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { rate, seed, type Schedule } from './EpisodeSchedule'

function header(frames: number) {
  const bytes = Buffer.alloc(44)
  bytes.write('RIFF')
  bytes.writeUInt32LE(36 + frames * 2, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(rate, 24)
  bytes.writeUInt32LE(rate * 2, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(frames * 2, 40)
  return bytes
}

// Integer triangle tones with changing pitch make boundary samples reproducible across platforms.
function signal(index: number, pcm: Buffer) {
  const period = 120 + ((index * seed) % 241)
  for (let i = 0; i < pcm.length / 2; i++) {
    const phase = ((i + index) % period) / period
    pcm.writeInt16LE(Math.round((Math.abs(phase - 0.5) - 0.25) * 16384), i * 2)
  }
}

export function writeMedia(root: string, schedule: Schedule, baked: boolean) {
  const id = '43000000-0000-4000-8000-000000000001'
  const path = `media/${id}/episode.wav`
  const frames = baked ? schedule.bakedFrames : schedule.sourceFrames
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  const fd = openSync(file, 'wx')
  const hash = createHash('sha256')
  const write = (bytes: Buffer) => {
    hash.update(bytes)
    let offset = 0
    while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset)
  }
  try {
    write(header(frames))
    const pcm = Buffer.alloc(schedule.blockFrames * 2)
    const silence = Buffer.alloc(rate * 2)
    for (const block of schedule.blocks) {
      signal(block.index, pcm)
      if (!baked) write(pcm)
      else {
        const split = (block.delay.sourceFrame - block.sourceFrame) * 2
        write(pcm.subarray(0, split))
        write(silence.subarray(0, block.delay.frames * 2))
        write(pcm.subarray(split))
      }
    }
  } finally {
    closeSync(fd)
  }
  return {
    id,
    displayName: 'Episode',
    location: { mode: 'copy', path },
    fingerprint: { byteLength: 44 + frames * 2, modifiedTimeMs: 0, sha256: hash.digest('hex') },
    metadata: {
      durationSeconds: frames / rate,
      sampleRate: rate,
      channels: 1,
      codec: 'pcm_s16le',
      bitrateKbps: 768,
    },
  }
}
