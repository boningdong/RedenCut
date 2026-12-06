import type { RendererSpeechAnalysis, TranscriptUnit } from '@shared/speech.types'

type AcousticUnit = RendererSpeechAnalysis['alignment']['acousticEditUnits'][number]

interface SourceWord {
  unit: TranscriptUnit
  serializedId: string
  acoustic: AcousticUnit | undefined
  anchor: AcousticUnit | undefined
  leadingSpace: boolean
}

interface SourceInterval {
  acoustic: AcousticUnit
  maxEnd: number
}

/** Selects source words independently of their clip identity and timeline position. */
class TranscriptSourceIndex {
  readonly attribution
  private readonly words: SourceWord[]
  private readonly indicesByTimedUnit = new Map<TranscriptUnit['id'], number[]>()
  private readonly unbound: number[] = []
  private readonly intervals: SourceInterval[]
  private ranges = new Map<string, SourceWord[]>()
  private previousRanges = new Map<string, SourceWord[]>()

  constructor(analysis: RendererSpeechAnalysis) {
    this.attribution = new Map(
      (analysis.speakerAttribution?.attributions ?? []).map((a) => [a.acousticEditUnitId, a]),
    )
    const acousticByUnit = new Map(
      analysis.alignment.acousticEditUnits.flatMap((acoustic) =>
        acoustic.transcriptUnitIds.map((id) => [id, acoustic] as const),
      ),
    )
    const units = analysis.transcript.units
    const following = new Array<number | undefined>(units.length)
    let next: number | undefined
    for (let index = units.length - 1; index >= 0; index--) {
      if (acousticByUnit.has(units[index].id)) next = index
      following[index] = next
    }
    let previous: number | undefined
    this.words = units.map((unit, index) => {
      const acoustic = acousticByUnit.get(unit.id)
      if (acoustic) previous = index
      const next = following[index]
      const anchorIndex =
        next !== undefined && (previous === undefined || next - index < index - previous)
          ? next
          : previous
      const anchorUnit = anchorIndex === undefined ? undefined : units[anchorIndex]
      if (anchorUnit) {
        const members = this.indicesByTimedUnit.get(anchorUnit.id) ?? []
        members.push(index)
        this.indicesByTimedUnit.set(anchorUnit.id, members)
      } else this.unbound.push(index)
      return {
        unit,
        serializedId: JSON.stringify(unit.id),
        acoustic,
        anchor: anchorUnit && acousticByUnit.get(anchorUnit.id),
        leadingSpace:
          index > 0 &&
          unit.kind === 'speech' &&
          /^[\p{L}\p{N}]/u.test(unit.text) &&
          !/^\p{Script=Han}/u.test(unit.text) &&
          /[\p{L}\p{N}.!?,;:]$/u.test(units[index - 1].text) &&
          !/\p{Script=Han}$/u.test(units[index - 1].text),
      }
    })
    let maxEnd = -Infinity
    this.intervals = analysis.alignment.acousticEditUnits
      .slice()
      .sort((a, b) => a.sourceStart - b.sourceStart)
      .map((acoustic) => ({
        acoustic,
        maxEnd: (maxEnd = Math.max(maxEnd, acoustic.sourceEnd)),
      }))
  }

  beginProjection() {
    this.previousRanges = this.ranges
    this.ranges = new Map()
  }

  wordsInRange(start: number, end: number): SourceWord[] {
    const key = `${start}:${end}`
    const words = this.ranges.get(key) ?? this.previousRanges.get(key) ?? this.query(start, end)
    this.ranges.set(key, words)
    return words
  }

  private query(start: number, end: number): SourceWord[] {
    const { intervals } = this
    let low = 0
    let high = intervals.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (intervals[middle].acoustic.sourceStart < end) low = middle + 1
      else high = middle
    }
    const included = new Set(this.unbound)
    // Scan only intervals whose prefix can still reach the range, including long nested units.
    for (let index = low - 1; index >= 0 && intervals[index].maxEnd > start; index--) {
      const { acoustic } = intervals[index]
      if (acoustic.sourceEnd <= start) continue
      for (const id of acoustic.transcriptUnitIds) {
        for (const member of this.indicesByTimedUnit.get(id) ?? []) included.add(member)
      }
    }
    return [...included].sort((a, b) => a - b).map((index) => this.words[index])
  }
}

const indices = new WeakMap<RendererSpeechAnalysis, TranscriptSourceIndex>()

export interface IndexedTranscriptSource {
  analysis: RendererSpeechAnalysis
  index: TranscriptSourceIndex
}

export function indexTranscriptSources(analyses: RendererSpeechAnalysis[]) {
  return new Map<RendererSpeechAnalysis['audioSourceId'], IndexedTranscriptSource>(
    analyses.map((analysis) => {
      let index = indices.get(analysis)
      if (!index) {
        index = new TranscriptSourceIndex(analysis)
        indices.set(analysis, index)
      }
      index.beginProjection()
      return [analysis.audioSourceId, { analysis, index }] as const
    }),
  )
}
