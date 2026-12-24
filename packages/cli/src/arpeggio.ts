// Which of its notes an arpeggio plays.

import { prngNext } from '@score/core'

const wrap = (position: number, length: number): number => position % length

/**
 * Index of the note at some position, for each way through the notes. A function of the position alone.
 *
 * @example
 * ```ts
 * [0, 1, 2, 3, 4].map(position => ARPEGGIOS.pingpong(position, 3, 1)) // [0, 1, 2, 1, 0]
 * ```
 */
export const ARPEGGIOS: Readonly<Record<string, (position: number, length: number, seed: number) => number>> = {
  up:       wrap,
  down:     (position, length) => length - 1 - wrap(position, length),
  pingpong: (position, length) => {
    const place = wrap(position, Math.max(1, 2 * (length - 1)))
    return place < length ? place : 2 * (length - 1) - place
  },
  random:   (position, length, seed) => Math.floor(prngNext((seed + position * 7919) >>> 0)[0] * length),
}
