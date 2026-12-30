import { closeSync, fstatSync, openSync, readSync } from 'node:fs'

// Skip payloads by offset: even a very large fixture needs only the RIFF and chunk headers.
export function pcmWaveDuration(path: string) {
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size
    function read(offset: number, length: number) {
      const buffer = Buffer.alloc(length)
      if (readSync(fd, buffer, 0, length, offset) !== length)
        throw new Error('Truncated WAV header')
      return buffer
    }
    const header = read(0, 12)
    if (
      header.toString('latin1', 0, 4) !== 'RIFF' ||
      header.toString('latin1', 8) !== 'WAVE' ||
      header.readUInt32LE(4) + 8 !== size
    )
      throw new Error('Invalid RIFF/WAVE header or size')
    let hasFormat = false
    let frames = 0
    let chunks = 0
    for (let offset = 12; offset < size;) {
      if (++chunks > 4096) throw new Error('Too many WAV chunks')
      const chunk = read(offset, 8)
      const id = chunk.toString('latin1', 0, 4)
      const length = chunk.readUInt32LE(4)
      offset += 8
      const next = offset + length + (length % 2)
      if (next > size) throw new Error('Truncated WAV chunk')
      if (id === 'fmt ') {
        if (hasFormat || (length !== 16 && length !== 18))
          throw new Error('Invalid WAV format chunk')
        const fmt = read(offset, length)
        if (
          fmt.readUInt16LE(0) !== 1 ||
          fmt.readUInt16LE(2) !== 1 ||
          fmt.readUInt32LE(4) !== 16000 ||
          fmt.readUInt32LE(8) !== 32000 ||
          fmt.readUInt16LE(12) !== 2 ||
          fmt.readUInt16LE(14) !== 16 ||
          (length === 18 && fmt.readUInt16LE(16) !== 0)
        )
          throw new Error('Expected mono 16 kHz 16-bit PCM WAV')
        hasFormat = true
      } else if (id === 'data') {
        if (!hasFormat || frames || !length || length % 2) throw new Error('Invalid WAV data chunk')
        frames = length / 2
      }
      offset = next
    }
    if (!frames) throw new Error('Missing WAV data')
    return frames / 16000
  } finally {
    closeSync(fd)
  }
}
