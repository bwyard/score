// Which tracks sound in a bar, and how loud. Everything here is a function of the bar.

import type { InstrumentDescriptor, SongDefinition } from '@score/dsl'

type Track = SongDefinition['tracks'][number]
type Arrangement = SongDefinition['arrangement']
type BarSettings = Pick<InstrumentDescriptor, '_fromBar' | '_untilBar' | '_fadeInBars' | '_fadeOutBars'>

const clamp = (level: number): number => Math.max(0, Math.min(1, level))

const idOf = (track: Track): string => track._type === 'TrackComponent' ? track.component.id : track.id

const sectionAt = (arrangement: Arrangement, bar: number): Arrangement[number] | undefined => {
  const total = arrangement.reduce((sum, section) => sum + section.bars, 0)
  const ends = arrangement.map((_, i) => arrangement.slice(0, i + 1).reduce((sum, section) => sum + section.bars, 0))
  return arrangement[ends.findIndex(end => bar % total < end)]
}

/**
 * Tell whether the arrangement leaves a track out of a bar.
 *
 * @param bar - Bar counted from the start of the song. The arrangement repeats when it ends.
 * @param arrangement - Sections of the song. With none, every track plays.
 * @param trackId - Id of the track.
 * @returns `true` when the track is silent in that bar.
 *
 * @example
 * ```ts
 * muteEnvelope(0, [Intro(4, [bass])], kick.id) // true
 * ```
 */
export const muteEnvelope = (bar: number, arrangement: Arrangement, trackId: string): boolean => {
  const section = sectionAt(arrangement, bar)
  return section !== undefined && !section.tracks.some(track => idOf(track) === trackId)
}

/**
 * Tell whether a bar lies between a track's `.fromBar()` and `.untilBar()`.
 *
 * @param track - Track settings.
 * @param bar - Bar counted from the start of the song.
 * @returns `true` when the track plays in that bar.
 *
 * @example
 * ```ts
 * isInRange({ _fromBar: 4 }, 3) // false
 * ```
 */
export const isInRange = (track: BarSettings, bar: number): boolean =>
  bar >= (track._fromBar ?? 0) && bar < (track._untilBar ?? Infinity)

/**
 * Give the level of a track's fades at the start of a bar.
 *
 * A fade-in starts at `.fromBar()`, or at the start of the song. A fade-out ends at `.untilBar()`
 * and does nothing without one.
 *
 * @param track - Track settings.
 * @param bar - Bar counted from the start of the song.
 * @returns Level from `0` to `1`.
 *
 * @example
 * ```ts
 * fadeLevel({ _fadeInBars: 4 }, 1) // 0.25
 * ```
 */
export const fadeLevel = (track: BarSettings, bar: number): number => {
  const { _fromBar: from = 0, _untilBar: until, _fadeInBars: fadeIn = 0, _fadeOutBars: fadeOut = 0 } = track
  const rising = fadeIn > 0 ? clamp((bar - from) / fadeIn) : 1
  const falling = fadeOut > 0 && until !== undefined ? clamp((until - bar) / fadeOut) : 1
  return Math.min(rising, falling)
}
