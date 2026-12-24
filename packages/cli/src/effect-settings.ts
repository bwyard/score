// The effects of a part, with the settings that the audio effects understand.

import type { EffectDescriptor } from '@score/core'
import type { PartDescriptor } from '@score/dsl'

const BEATS_IN_WHOLE_NOTE = 4
const LENGTHENED: Readonly<Record<string, number>> = { t: 2 / 3, '.': 3 / 2, d: 3 / 2 }

/** These have a filter of their own. For all others it is an effect. */
const OWN_FILTER: ReadonlySet<string> = new Set(['synth', 'subsynth', 'pad', 'supersaw', 'bass-303'])

/**
 * A note length in seconds.
 *
 * @param length - `'8n'`, `'8t'` for a triplet, `'8n.'` or `'8d'` for a dotted note. `'1/8d'` means the same as `'8d'`.
 * @param bpm - Tempo of the song.
 * @returns Seconds, or nothing when the text is no note length.
 *
 * @example
 * ```ts
 * secondsOf('8n', 120) // 0.25
 * ```
 */
export const secondsOf = (length: string, bpm: number): number | undefined => {
  const [, note, kind = ''] = /^(?:1\/)?(1|2|4|8|16|32|64)n?([t.d]?)$/.exec(length) ?? []
  return note === undefined ? undefined : BEATS_IN_WHOLE_NOTE / Number(note) * (LENGTHENED[kind] ?? 1) * 60 / bpm
}

/**
 * The effects of a part in the order they are heard, its `.filter()` first.
 *
 * @param part - The part.
 * @returns The effects, or nothing when it has none.
 *
 * @example
 * ```ts
 * effectsOf(Kick(4).filter(200)) // [{ effectType: 'filter', props: { type: 'lowpass', frequency: 200 }, … }]
 * ```
 */
export const effectsOf = ({ instrumentType, _filter, _effects }: PartDescriptor): ReadonlyArray<EffectDescriptor> | undefined =>
  _filter === undefined || OWN_FILTER.has(instrumentType)
    ? _effects
    : [{ _type: 'EffectDescriptor', effectType: 'filter', props: { type: 'lowpass', ..._filter } }, ...(_effects ?? [])]
