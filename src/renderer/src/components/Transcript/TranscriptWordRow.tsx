import { Fragment, memo } from 'react'
import { BookmarkButton } from '../Bookmarks/BookmarkButton'
import { transcriptWordKey, type TranscriptOccurrence } from '../../domain/transcriptProjection'
import type { PositionedBookmark } from '../../domain/TimelineBookmarks'
import {
  CanonicalTranscriptUnit,
  sameTranscriptWord,
  type BindTranscriptWord,
} from './CanonicalTranscriptUnit'

interface Props {
  units: TranscriptOccurrence[]
  bind: BindTranscriptWord
  color?: string
  inlineBookmarks: ReadonlyMap<string, PositionedBookmark[]>
  isHighlighted: (unit: TranscriptOccurrence) => boolean
}

/** Compare text and its decorations; current timing belongs to the document controller. */
export const TranscriptWordRow = memo(
  function TranscriptWordRow({ units, bind, color, inlineBookmarks, isHighlighted }: Props) {
    return units.map((unit) => (
      <Fragment key={transcriptWordKey(unit)}>
        {inlineBookmarks.get(transcriptWordKey(unit))?.map((bookmark) => (
          <BookmarkButton key={bookmark.id} bookmark={bookmark} surface="inline" />
        ))}
        <CanonicalTranscriptUnit
          unit={unit}
          bind={bind}
          color={color}
          highlighted={isHighlighted(unit)}
        />
      </Fragment>
    ))
  },
  (a, b) =>
    a.bind === b.bind &&
    a.color === b.color &&
    a.units.length === b.units.length &&
    a.units.every((unit, index) => {
      const next = b.units[index]
      return (
        sameTranscriptWord(unit, next) &&
        a.inlineBookmarks.get(transcriptWordKey(unit)) ===
          b.inlineBookmarks.get(transcriptWordKey(next)) &&
        (a.isHighlighted === b.isHighlighted || a.isHighlighted(unit) === b.isHighlighted(next))
      )
    }),
)
