import { hasSamePlaybackStructure } from './PlaybackStructure'
import type { AudioSourceId, Track } from '@shared/ProjectTypes'
import type {
  AudioSampleProvider,
  IAudioPlayer,
  PlaybackDiagnostics,
  PlaybackMode,
  RenderAudioPlayer,
} from '@shared/PlayerTypes'
import { buildAudioRenderPlan } from '@shared/audio/AudioRenderPlanBuilder'
import { timelineToOutputFrame, outputToTimelineFrame } from '@shared/audio/TimelineTimeMap'

/** Keeps editing surfaces in timeline coordinates while the engine runs a contracted output clock. */
export class PlaybackTimelineAdapter implements IAudioPlayer {
  private tracks: Track[] = []
  private mode: PlaybackMode = 'timeline'
  private plan = buildAudioRenderPlan([], 'timeline')
  private durationListeners = new Set<(duration: number) => void>()
  private pausedBookmarkTime: number | undefined
  constructor(private readonly raw: RenderAudioPlayer) {}

  private timelineTime(output: number): number {
    if (this.pausedBookmarkTime !== undefined) return this.pausedBookmarkTime
    const { sampleRate, timeMap } = this.plan
    return outputToTimelineFrame(timeMap, Math.round(output * sampleRate)) / sampleRate
  }
  private outputTime(timeline: number): number {
    return timelineToOutputFrame(this.plan.timeMap, Math.round(timeline * 48000)) / 48000
  }
  setPlaybackMode(mode: PlaybackMode): void {
    if (mode === this.mode) return
    const position = this.getCurrentTime()
    this.mode = mode
    this.plan = buildAudioRenderPlan(this.tracks, mode)
    this.raw.setPlaybackMode(mode)
    if (Math.abs(this.raw.getCurrentTime() - this.outputTime(position)) > 0.5 / 48000)
      this.seekTo(position, { preserveTimelinePosition: this.pausedBookmarkTime !== undefined })
    this.durationListeners.forEach((listener) => listener(this.getDuration()))
  }
  setTracks(tracks: Track[]): void {
    if (hasSamePlaybackStructure(this.tracks, tracks)) {
      this.tracks = tracks
      this.raw.setTracks(tracks)
      return
    }
    const previous = this.plan
    const position = this.getCurrentTime()
    this.tracks = tracks
    this.plan = buildAudioRenderPlan(tracks, this.mode)
    this.raw.setTracks(tracks)
    if (
      JSON.stringify(previous.timeMap) !== JSON.stringify(this.plan.timeMap) &&
      Math.abs(this.raw.getCurrentTime() - this.outputTime(position)) > 0.5 / 48000
    )
      this.seekTo(position, { preserveTimelinePosition: this.pausedBookmarkTime !== undefined })
    this.durationListeners.forEach((listener) => listener(this.getDuration()))
  }
  seekTo(timelineTime: number, options?: { preserveTimelinePosition?: boolean }): void {
    this.pausedBookmarkTime =
      options?.preserveTimelinePosition && !this.raw.isPlaying() ? timelineTime : undefined
    this.raw.seekTo(this.outputTime(timelineTime))
  }
  seekToOutputTime(outputTime: number): number {
    this.pausedBookmarkTime = undefined
    this.raw.seekTo(outputTime)
    return this.timelineTime(outputTime)
  }
  getCurrentTime(): number {
    return this.timelineTime(this.raw.getCurrentTime())
  }
  getDuration(): number {
    return this.plan.timeMap.timelineDurationFrames / 48000
  }
  getOutputCurrentTime(): number {
    return this.raw.getCurrentTime()
  }
  getOutputDuration(): number {
    return this.plan.durationFrames / 48000
  }
  play(): Promise<void> {
    this.pausedBookmarkTime = undefined
    return this.raw.play()
  }
  pause(): void {
    this.raw.pause()
  }
  playPause(): Promise<void> {
    this.pausedBookmarkTime = undefined
    return this.raw.playPause()
  }
  isPlaying(): boolean {
    return this.raw.isPlaying()
  }
  registerAudioSource(id: AudioSourceId, samples: AudioSampleProvider): Promise<void> {
    return this.raw.registerAudioSource(id, samples)
  }
  removeAudioSource(id: AudioSourceId): void {
    this.raw.removeAudioSource(id)
  }
  getDiagnostics(): PlaybackDiagnostics {
    return this.raw.getDiagnostics()
  }
  onTimeUpdate(callback: (time: number) => void): () => void {
    return this.raw.onTimeUpdate((time) => callback(this.timelineTime(time)))
  }
  onDurationChange(callback: (duration: number) => void): () => void {
    this.durationListeners.add(callback)
    return () => this.durationListeners.delete(callback)
  }
  onPlayStateChange(callback: (playing: boolean) => void): () => void {
    return this.raw.onPlayStateChange(callback)
  }
  onEnded(callback: () => void): () => void {
    return this.raw.onEnded(callback)
  }
  onPreparationStateChange(callback: (preparing: boolean) => void): () => void {
    return this.raw.onPreparationStateChange?.(callback) ?? (() => {})
  }
  onError(callback: (error: Error) => void): () => void {
    return this.raw.onError(callback)
  }
  destroy(): Promise<void> {
    this.durationListeners.clear()
    return this.raw.destroy()
  }
}
