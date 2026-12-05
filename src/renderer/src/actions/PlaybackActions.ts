import { getAudioPlayerInstance, type RenderAudioPlayer } from '@shared/PlayerTypes'
import { usePlaybackStore } from '../stores/PlaybackStore'
import { useEditorStore } from '../stores/editor.store'
import { resolvePlaybackTimeInput, type PlaybackTimeInput } from '../domain/PlaybackTimeInput'

export function seekFromTranscript(time: number): void {
  const player = getAudioPlayerInstance()
  if (!player) return
  player.seekTo(time)
  usePlaybackStore.getState().revealTimelineTime(time)
}

export function seekFromTransport(
  input: PlaybackTimeInput,
): 'applied' | 'out-of-range' | 'unavailable' {
  const player = getAudioPlayerInstance()
  const duration = player?.getOutputDuration?.()
  const currentTime = player?.getOutputCurrentTime?.()
  if (
    !player?.seekToOutputTime ||
    duration === undefined ||
    duration <= 0 ||
    currentTime === undefined
  )
    return 'unavailable'

  const target = resolvePlaybackTimeInput(input, currentTime, duration)
  if (target === null) return 'out-of-range'

  const timelineTime = player.seekToOutputTime(target)
  usePlaybackStore.getState().revealTimelineTime(timelineTime)
  return 'applied'
}

/** Mode updates rebuild the engine plan; no UI-time polling or boundary seeks. */
export function attachRedactionPreview(
  player: Pick<RenderAudioPlayer, 'setPlaybackMode'>,
): () => void {
  player.setPlaybackMode(useEditorStore.getState().previewMode ? 'edited' : 'timeline')
  return useEditorStore.subscribe((state, previous) => {
    if (state.previewMode !== previous.previewMode)
      player.setPlaybackMode(state.previewMode ? 'edited' : 'timeline')
  })
}

export async function togglePlayback(): Promise<void> {
  await getAudioPlayerInstance()?.playPause()
}
