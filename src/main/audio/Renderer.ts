import type { ProjectFile } from '@shared/ProjectTypes'
import { inputLayoutArgs, type ChannelLayout } from './PcmChannelLayout'

/** FFmpeg encodes the already mixed, bounded Float32 input stream. */
export function buildStreamingRenderArgs(
  format: NonNullable<ProjectFile['export']>['format'],
  layout: ChannelLayout,
  sampleRate: number,
  outputPath: string,
): string[] {
  return [
    '-nostdin',
    '-y',
    '-f',
    'f32le',
    '-ar',
    String(sampleRate),
    ...inputLayoutArgs(layout),
    '-i',
    'pipe:0',
    ...formatToEncodeArgs(format),
    outputPath,
  ]
}

export function formatToEncodeArgs(format: string): string[] {
  switch (format) {
    case 'wav':
      return ['-c:a', 'pcm_s16le']
    case 'aac':
      return ['-c:a', 'aac', '-b:a', '192k']
    case 'flac':
      return ['-c:a', 'flac']
    case 'mp3':
    default:
      return ['-c:a', 'libmp3lame', '-q:a', '2']
  }
}
