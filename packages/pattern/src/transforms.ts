import type { PatternInput, PatternFn } from './types.js'
import { resolvePattern } from './types.js'

// ── Inline Mulberry32 PRNG — deterministic, seedable, no external dep ─────────
// Pure step function: (seed: uint32) => [value_in_0_1, nextSeed].
// Same algorithm as @prime/prime-random prngNext — cross-platform reproducible.
const prngNext = (seed: number): [number, number] => {
  const s = (seed + 0x6D2B79F5) >>> 0
  let t = Math.imul(s ^ (s >>> 15), 1 | s)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) >>> 0
  return [((t ^ (t >>> 14)) >>> 0) / 0x100000000, s]
}

const STEPS_PER_BAR = 16

/** A pattern's own steps, however far along it `position` is. */
const valueAt = <T>(pattern: PatternInput<T>, position: number, seed?: number): T =>
  Array.isArray(pattern)
    ? pattern[position % pattern.length] as T
    : pattern(position % STEPS_PER_BAR, Math.floor(position / STEPS_PER_BAR), seed)

/** Read a pattern `n` times faster. Counted from the start of the song, so slow patterns cross bar lines. */
const atSpeed = <T>(n: number, pattern: PatternInput<T>): PatternFn<T> =>
  (step, bar, seed) => {
    const now = bar * STEPS_PER_BAR + step
    const position = Math.ceil(now * n - 1e-9)
    return position < (now + 1) * n - 1e-9 ? valueAt(pattern, position, seed) : 0 as T
  }

/**
 * Double (or multiply) the playback speed of a pattern.
 * Each step plays `n` times faster — a 4/4 kick becomes a rapid 16th-note fill.
 *
 * The result stays on the 16th-note grid, so steps that would fall between two 16ths are left out.
 *
 * @param n - Speed multiplier. `2` = double time, `4` = quadruple time. Must be \> 0.
 * @param pattern - Source pattern as an array or step function.
 * @returns A step function playing the pattern at `n×` speed.
 *
 * @example
 * ```ts
 * // Buildup: kick doubles in speed every 4 bars
 * const kick = Kick({ pattern: every(4, p => fast(2, p), [1, 0, 0, 0]) })
 * ```
 *
 * @see {@link slow} — the inverse: halve the speed
 * @see {@link every} — apply fast conditionally per bar
 */
export const fast = <T>(n: number, pattern: PatternInput<T>): PatternFn<T> =>
  atSpeed(n, pattern)

/**
 * Halve (or divide) the playback speed of a pattern.
 * The gaps between hits get `n` times longer — a driving 8th-note bass becomes a slow half-time groove.
 * A one-bar pattern takes `n` bars. Every hit still sounds once.
 *
 * @param n - Speed divisor. `2` = half time, `4` = quarter time. Must be \> 0.
 * @param pattern - Source pattern as an array or step function.
 * @returns A step function playing the pattern at `1/n` speed.
 *
 * @example
 * ```ts
 * // Half-time snare feel — snare lands on beat 3 instead of 2 and 4
 * const snare = Snare({ pattern: slow(2, [0, 0, 1, 0,  0, 0, 1, 0]) })
 * ```
 *
 * @see {@link fast} — the inverse: multiply the speed
 * @see {@link every} — apply slow conditionally per bar
 */
export const slow = <T>(n: number, pattern: PatternInput<T>): PatternFn<T> =>
  atSpeed(1 / n, pattern)

/**
 * Reverse a pattern — plays it backwards from last step to first.
 * A four-on-the-floor reversed becomes a last-beat accent; a melodic phrase plays in retrograde.
 *
 * @param pattern - Source pattern as an array or step function.
 * @returns A step function that reads the pattern in reverse order.
 *
 * @example
 * ```ts
 * // Reverse a riff on every other bar for a call-and-response feel
 * const lead = Synth({ pattern: every(2, rev, ['C4', 'E4', 'G4', 'A4']) })
 * ```
 *
 * @see {@link shift} — rotate the pattern instead of reversing
 * @see {@link every} — apply rev conditionally per bar
 */
export const rev = <T>(pattern: PatternInput<T>): PatternFn<T> =>
  (step: number, bar: number, seed?: number) => {
    const arr = resolvePattern(pattern, Array.isArray(pattern) ? pattern.length : 16, bar, seed)
    return arr[arr.length - 1 - (step % arr.length)] as T
  }

/**
 * Apply a transform to a pattern on every `n`th bar.
 * Use it to add fills, reverse phrases, or introduce variation without breaking the loop.
 *
 * @param n - Bar interval. `2` = every other bar, `4` = every fourth bar.
 * @param transform - Function that receives the pattern and returns a transformed version.
 * @param pattern - Source pattern as an array or step function.
 * @returns A step function that uses the transformed pattern on bar `0, n, 2n, …` and the original otherwise.
 *
 * @example
 * ```ts
 * // Kick doubles in speed every 4 bars — classic techno buildup
 * const kick = Kick({ pattern: every(4, p => fast(2, p), [1, 0, 0, 0]) })
 *
 * // Reverse the hi-hat pattern every other bar
 * const hat = HiHat({ pattern: every(2, rev, [1, 0, 1, 1]) })
 * ```
 *
 * @see {@link fast} — speed up a pattern
 * @see {@link rev} — reverse a pattern
 * @see {@link degrade} — randomly drop hits for variation
 */
export const every = <T>(
  n: number,
  transform: (p: PatternInput<T>) => PatternInput<T>,
  pattern: PatternInput<T>,
): PatternFn<T> =>
  (step: number, bar: number, seed?: number) => {
    const active = bar % n === 0 ? transform(pattern) : pattern
    const arr = resolvePattern(active, Array.isArray(active) ? active.length : 16, bar, seed)
    return arr[step % arr.length] as T
  }

/**
 * Randomly silence hits in a pattern — the higher the probability, the more gaps appear.
 * Uses a deterministic seed (step + bar) so the pattern is consistent within a bar
 * but varies across bars, giving a humanised, glitchy feel.
 *
 * @param probability - Drop chance per hit, from `0` to `1`. `0` = keep all hits, `1` = drop all hits.
 * @param pattern - Source pattern as an array or step function. Zeros are always preserved.
 * @returns A step function that passes zeros through and drops active steps by `probability`.
 *
 * @example
 * ```ts
 * // Hi-hats with 30% of the hits missing
 * const hat = HiHat({ pattern: degrade(0.3, [1, 1, 1, 1]) })
 * ```
 *
 * @see {@link every} — apply transforms conditionally per bar
 * @see {@link stack} — layer patterns together
 */
export const degrade = (probability: number, pattern: PatternInput): PatternFn<number> =>
  (step: number, bar: number, songSeed?: number) => {
    const arr = resolvePattern(pattern, Array.isArray(pattern) ? pattern.length : 16, bar, songSeed)
    const val = arr[step % arr.length] ?? 0
    if (val === 0) return 0
    // Deterministic per (step, bar, songSeed) — same inputs, same output
    const prnSeed = ((step * 1237 + bar * 4567) ^ (songSeed ?? 0)) >>> 0
    const [rand] = prngNext(prnSeed)
    return rand < probability ? 0 : val
  }

/**
 * Rotate a pattern by `n` steps — pushes every hit forward (or back for negative values).
 * Use it to offset a syncopated groove, delay a snare, or create phasing patterns.
 *
 * @param n - Step offset. Positive = shift right (later), negative = shift left (earlier).
 * @param pattern - Source pattern as an array or step function.
 * @returns A step function that reads the pattern offset by `n` steps.
 *
 * @example
 * ```ts
 * // Snare lands one 16th late — classic shuffle pocket
 * const snare = Snare({ pattern: shift(1, [0, 0, 1, 0,  0, 0, 1, 0]) })
 *
 * // Phase two hi-hat patterns against each other
 * const hat1 = HiHat({ pattern: [1, 0, 1, 0] })
 * const hat2 = HiHat({ pattern: shift(1, [1, 0, 1, 0]) })
 * ```
 *
 * @see {@link rev} — reverse a pattern instead of rotating
 * @see {@link stack} — combine two patterns at the same position
 */
export const shift = <T>(n: number, pattern: PatternInput<T>): PatternFn<T> =>
  (step: number, bar: number, seed?: number) => {
    const arr = resolvePattern(pattern, Array.isArray(pattern) ? pattern.length : 16, bar, seed)
    return arr[((step - n) % arr.length + arr.length) % arr.length] as T
  }

/**
 * Layer multiple patterns into one by merging hits at each step.
 *
 * For number patterns: a step is active if ANY input pattern has a non-zero value at that step —
 * the first non-zero value found is returned (preserving velocity/accent data).
 * For string patterns: returns the first non-empty string value at each step.
 * Accepts any mix of array patterns and step functions.
 *
 * @param patterns - Two or more patterns to layer together.
 * @returns A pattern function that merges all inputs at each step.
 *
 * @example
 * ```ts
 * // Combine kick and snare patterns into one composite rhythm
 * const combined = stack(
 *   [1, 0, 0, 0,  1, 0, 0, 0],  // kick
 *   [0, 0, 1, 0,  0, 0, 1, 0],  // snare
 * )
 * // step 0 → 1 (kick), step 2 → 1 (snare), step 4 → 1 (kick)
 *
 * // Layer two euclidean rhythms for a polyrhythmic groove
 * const poly = stack(euclidean(3, 8), euclidean(5, 8))
 * ```
 *
 * @see {@link beat} — shorthand for creating a single pattern array
 * @see {@link every} — apply transforms conditionally per bar
 */
export const stack = <T extends number | string>(
  ...patterns: PatternInput<T>[]
): PatternFn<T> =>
  (step: number, bar: number, seed?: number): T => {
    const maxLen = patterns.reduce(
      (m, p) => Math.max(m, Array.isArray(p) ? p.length : 16), 16
    )
    for (const pat of patterns) {
      const arr = resolvePattern(pat, Array.isArray(pat) ? pat.length : maxLen, bar, seed)
      const val = arr[step % arr.length]
      if (val !== undefined && val !== 0 && val !== '') return val
    }
    return 0 as T
  }

/**
 * Shorthand for creating a pattern array — reads like drum notation.
 * Identical to writing an array literal; exists so patterns read like music rather than data.
 *
 * @param steps - Step values. Use `1` for hit, `0` for rest in rhythmic patterns;
 *   note names (e.g. `'A3'`, `'C4'`) for melodic patterns.
 * @returns Array of step values — exactly `[...steps]`.
 *
 * @example
 * ```ts
 * beat(1, 0, 0, 0)                     // → [1, 0, 0, 0]  four-on-the-floor kick
 * beat(0, 0, 1, 0)                     // → [0, 0, 1, 0]  backbeat snare
 * beat(1, 0, 1, 0, 1, 0)               // → [1, 0, 1, 0, 1, 0]  straight 8ths
 *
 * const kick = Kick({ pattern: beat(1, 0, 0, 0,  1, 0, 0, 0) })
 * const groove = stack(
 *   beat(1, 0, 0, 0,  1, 0, 0, 0),   // kick
 *   beat(0, 0, 1, 0,  0, 0, 1, 0),   // snare
 * )
 * ```
 *
 * @see {@link euclidean} — for mathematically distributed rhythms
 * @see {@link stack} — for layering multiple beat patterns
 */
export const beat = <T>(...steps: T[]): T[] => [...steps]

/**
 * Add subtle velocity variation to a pattern — makes mechanical sequences feel human.
 *
 * Each active hit is multiplied by `(1 + amount × jitter)` where jitter is a
 * deterministic pseudo-random value in `[−1, 1]` derived from the step and bar number.
 * Zero steps are always preserved. The variation is reproducible — the same step+bar
 * always produces the same jitter, so patterns stay consistent within a bar.
 *
 * @param amount - Variation intensity, `0`–`1`. `0.05` = barely noticeable, `0.2` = loose live feel.
 * @param pattern - Source pattern. Non-zero values receive velocity variation.
 * @returns A step function applying velocity humanization.
 *
 * @example
 * ```ts
 * // Slightly humanized hi-hat — each hit varies ±15% in velocity
 * const hat = HiHat({ pattern: humanize(0.15, [1, 1, 1, 1]) })
 *
 * // Combine with degrade for a very loose feel
 * const loose = HiHat({ pattern: humanize(0.2, degrade(0.1, [1, 1, 1, 1])) })
 * ```
 *
 * @see {@link degrade} — randomly drop hits entirely
 * @see {@link every} — apply transforms conditionally per bar
 */
export const humanize = (amount: number, pattern: PatternInput): PatternFn<number> =>
  (step: number, bar: number, songSeed?: number): number => {
    const arr = resolvePattern(pattern, Array.isArray(pattern) ? pattern.length : 16, bar, songSeed)
    const val = arr[step % arr.length] ?? 0
    if (val === 0) return 0
    // Deterministic per (step, bar, songSeed) — jitter in [-1, 1]
    const prnSeed = (((step * 7919 + bar * 3571) ^ (step << 4)) ^ (songSeed ?? 0)) >>> 0
    const [rand] = prngNext(prnSeed)
    const jitter = rand * 2 - 1  // map [0,1) → [-1, 1)
    return val * (1 + amount * jitter)
  }
