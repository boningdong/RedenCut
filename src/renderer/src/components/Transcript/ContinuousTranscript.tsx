import { useMemo, type ReactNode } from 'react'
import type { TrackContent } from '@shared/ProjectTypes'
import { continuousTranscriptGroups } from '../../domain/ContinuousTranscriptGroups'
import { transcriptWordKey, type TranscriptOccurrence } from '../../domain/transcriptProjection'

/** Preserve occurrence identity and timeline order; speaker attribution only changes presentation. */
export function ContinuousTranscript({
  units,
  tracks,
  renderWords,
}: {
  tracks: TrackContent[]
  units: TranscriptOccurrence[]
  renderWords: (units: TranscriptOccurrence[]) => ReactNode
}) {
  const groups = useMemo(() => continuousTranscriptGroups(units, tracks), [units, tracks])
  return (
    <div className="transcript-continuous">
      {groups.map((group) => (
        <p key={transcriptWordKey(group[0])} className="transcript-words">
          {renderWords(group)}
        </p>
      ))}
    </div>
  )
}
