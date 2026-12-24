// Which pitch a written note becomes.

import { pitchClasses } from '@score/dsl'

const A4 = { hz: 440, midi: 69 }
const OCTAVE = 12

type ScaleSetting = { readonly name: string; readonly root: string }

const frequencyOf = (midi: number): number => A4.hz * 2 ** ((midi - A4.midi) / OCTAVE)

/**
 * The closest note of a scale, in whichever octave the note is.
 *
 * @param frequency - The note in Hz.
 * @param scale - Name and root of the scale.
 * @returns The frequency of the closest note that is in the scale.
 *
 * @example
 * ```ts
 * frequencyInScale(369, { name: 'dorian', root: 'D' }) // 349.23, an F
 * ```
 */
export const frequencyInScale = (frequency: number, { name, root }: ScaleSetting): number => {
  const classes = pitchClasses(name, root)
  const nearest = Math.round(A4.midi + OCTAVE * Math.log2(frequency / A4.hz))
  return Array.from({ length: 2 * OCTAVE + 1 }, (_, i) => nearest - OCTAVE + i)
    .filter(midi => classes.includes(((midi % OCTAVE) + OCTAVE) % OCTAVE))
    .map(frequencyOf)
    .reduce((best, note) => Math.abs(note - frequency) < Math.abs(best - frequency) ? note : best)
}
