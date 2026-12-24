import { describe, it, expect } from 'vitest'
import { fast, slow, rev, every, degrade, shift, humanize } from '../src/transforms.js'
import { resolvePattern } from '../src/types.js'
import type { PatternFn } from '../src/types.js'

describe('resolvePattern', () => {
  it('resolvePattern with array returns same array', () => {
    const arr = [1, 0, 1, 0]
    expect(resolvePattern(arr, 4)).toBe(arr)
  })

  it('resolvePattern with function calls it with correct step and bar', () => {
    const calls: Array<[number, number]> = []
    const fn = (step: number, bar: number): number => {
      calls.push([step, bar])
      return step + bar
    }
    const result = resolvePattern(fn, 3, 2)
    expect(calls).toEqual([[0, 2], [1, 2], [2, 2]])
    expect(result).toEqual([2, 3, 4])
  })

  it('resolvePattern with function returns array of correct length', () => {
    const fn = (step: number): number => step
    expect(resolvePattern(fn, 8)).toHaveLength(8)
  })
})

describe('rev', () => {
  it('rev([1,0,0,0]) → [0,0,0,1]', () => {
    const revFn = rev([1, 0, 0, 0])
    expect([0, 1, 2, 3].map(s => revFn(s, 0))).toEqual([0, 0, 0, 1])
  })

  it('rev reverses an even pattern', () => {
    const revFn = rev([1, 2, 3, 4])
    expect([0, 1, 2, 3].map(s => revFn(s, 0))).toEqual([4, 3, 2, 1])
  })
})

describe('degrade', () => {
  it('degrade(0, pat) never drops hits', () => {
    const pat = [1, 1, 1, 1, 1, 1, 1, 1]
    const degradeFn = degrade(0, pat)
    const result = Array.from({ length: 8 }, (_, s) => degradeFn(s, 0))
    expect(result).toEqual([1, 1, 1, 1, 1, 1, 1, 1])
  })

  it('degrade(1, pat) drops all hits', () => {
    const pat = [1, 1, 1, 1, 1, 1, 1, 1]
    const degradeFn = degrade(1, pat)
    const result = Array.from({ length: 8 }, (_, s) => degradeFn(s, 0))
    expect(result).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
  })

  it('degrade preserves zeros regardless of probability', () => {
    const pat = [0, 1, 0, 1]
    const degradeFn = degrade(0, pat)
    // Zeros always stay zero
    expect(degradeFn(0, 0)).toBe(0)
    expect(degradeFn(2, 0)).toBe(0)
  })

  it('same seed produces identical degrade output', () => {
    const pat = [1, 1, 1, 1, 1, 1, 1, 1]
    const fn = degrade(0.5, pat)
    const seed = 42
    const run1 = Array.from({ length: 8 }, (_, s) => fn(s, 0, seed))
    const run2 = Array.from({ length: 8 }, (_, s) => fn(s, 0, seed))
    expect(run1).toEqual(run2)
  })

  it('different seeds produce different degrade output', () => {
    const pat = [1, 1, 1, 1, 1, 1, 1, 1]
    const fn = degrade(0.5, pat)
    const run1 = Array.from({ length: 8 }, (_, s) => fn(s, 0, 42))
    const run2 = Array.from({ length: 8 }, (_, s) => fn(s, 0, 99999))
    expect(run1).not.toEqual(run2)
  })
})

describe('shift', () => {
  it('shift(1, [1,0,0,0]) → [0,1,0,0]', () => {
    const shiftFn = shift(1, [1, 0, 0, 0])
    expect([0, 1, 2, 3].map(s => shiftFn(s, 0))).toEqual([0, 1, 0, 0])
  })

  it('shift(2, [1,0,1,0]) rotates correctly', () => {
    const shiftFn = shift(2, [1, 0, 1, 0])
    expect([0, 1, 2, 3].map(s => shiftFn(s, 0))).toEqual([1, 0, 1, 0])
  })

  it('shift(0, pattern) returns same values', () => {
    const pat = [1, 0, 0, 1]
    const shiftFn = shift(0, pat)
    expect([0, 1, 2, 3].map(s => shiftFn(s, 0))).toEqual([1, 0, 0, 1])
  })
})

describe('slow', () => {
  const bar = (pattern: PatternFn<number>, n = 0) => Array.from({ length: 16 }, (_, step) => pattern(step, n)).join('')

  it('leaves twice the gap and plays every hit once', () => {
    expect(bar(slow(2, [1, 0, 1, 0]))).toBe('1000100010001000')
  })

  it('continues over the bar line', () => {
    const early = [1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]
    expect([0, 1, 2].map(n => bar(slow(2, early), n))).toEqual(['1010000000000000', '0000000000000010', '1010000000000000'])
  })
})

describe('fast', () => {
  const bar = (pattern: PatternFn<number>, n = 0) => Array.from({ length: 16 }, (_, step) => pattern(step, n)).join('')

  it('reads the pattern n times as fast', () => {
    expect(bar(fast(2, [1, 0, 0, 0]))).toBe('1010101010101010')
  })

  it('stays on the grid between whole speeds', () => {
    expect(bar(fast(1.5, [1, 0, 0]))).toBe('1010101010101010')
  })

  it('passes the bar and the seed on to a function', () => {
    const seen = fast(2, (step: number, at: number, seed?: number) => step + at * 100 + (seed ?? 0) * 10_000)
    expect([seen(0, 1, 3), seen(8, 1, 3)]).toEqual([30_200, 30_300])
  })
})

describe('every', () => {
  it('every(2, rev, pat) applies rev on even bars', () => {
    const pat = [1, 0, 0, 0]
    const everyFn = every(2, rev, pat)
    // bar=0 (even) → rev applied → [0,0,0,1]
    expect([0, 1, 2, 3].map(s => everyFn(s, 0))).toEqual([0, 0, 0, 1])
    // bar=1 (odd) → original → [1,0,0,0]
    expect([0, 1, 2, 3].map(s => everyFn(s, 1))).toEqual([1, 0, 0, 0])
  })
})

describe('humanize', () => {
  it('preserves zero steps', () => {
    const fn = humanize(1.0, [0, 1, 0, 1])
    expect(fn(0, 0)).toBe(0)
    expect(fn(2, 0)).toBe(0)
  })

  it('non-zero steps are non-zero after humanization', () => {
    const fn = humanize(0.1, [1, 0, 1, 0])
    expect(fn(1, 0)).toBe(0)    // step 1 → 0 in pattern, stays 0
    expect(fn(0, 0)).not.toBe(0)
    expect(fn(2, 0)).not.toBe(0)
  })

  it('amount=0 leaves all values unchanged', () => {
    const fn = humanize(0, [1, 0, 1, 0])
    expect(fn(0, 0)).toBe(1)
    expect(fn(2, 0)).toBe(1)
  })

  it('is deterministic — same step+bar always produces same value', () => {
    const fn = humanize(0.2, [1, 1, 1, 1])
    expect(fn(3, 5)).toBe(fn(3, 5))
    expect(fn(0, 0)).toBe(fn(0, 0))
  })

  it('varies across steps for non-zero amount', () => {
    const fn = humanize(0.3, [1, 1, 1, 1, 1, 1, 1, 1])
    const vals = [0, 1, 2, 3, 4, 5, 6, 7].map(s => fn(s, 0))
    const unique = new Set(vals)
    expect(unique.size).toBeGreaterThan(1)
  })

  it('wraps pattern correctly', () => {
    const fn = humanize(0, [1, 0])
    expect(fn(2, 0)).toBe(1)  // step 2 → index 0 → 1
    expect(fn(3, 0)).toBe(0)  // step 3 → index 1 → 0
  })

  it('same seed produces identical humanize output', () => {
    const pat = [1, 1, 1, 1, 1, 1, 1, 1]
    const fn = humanize(0.3, pat)
    const seed = 42
    const run1 = Array.from({ length: 8 }, (_, s) => fn(s, 0, seed))
    const run2 = Array.from({ length: 8 }, (_, s) => fn(s, 0, seed))
    expect(run1).toEqual(run2)
  })

  it('different seeds produce different humanize output', () => {
    const pat = [1, 1, 1, 1, 1, 1, 1, 1]
    const fn = humanize(0.3, pat)
    const run1 = Array.from({ length: 8 }, (_, s) => fn(s, 0, 42))
    const run2 = Array.from({ length: 8 }, (_, s) => fn(s, 0, 99999))
    expect(run1).not.toEqual(run2)
  })
})
