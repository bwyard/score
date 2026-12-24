/**
 * The next random number of a seed. The same seed always gives the same number.
 *
 * @remarks
 * Mulberry32 with an addition in place of its second exclusive or, so its numbers differ from those of
 * `@prime/prime-random`. They are spread just as evenly. Changing it would change every song that has a seed.
 *
 * @param seed - Any whole number.
 * @returns A number from 0 up to 1, and the seed for the one after it.
 *
 * @example
 * ```ts
 * const [chance, next] = prngNext(42)
 * ```
 */
export const prngNext = (seed: number): [number, number] => {
  const s = (seed + 0x6D2B79F5) >>> 0
  const mixed = Math.imul(s ^ (s >>> 15), 1 | s)
  const t = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) >>> 0
  return [((t ^ (t >>> 14)) >>> 0) / 0x100000000, s]
}
