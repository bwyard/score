import { describe, expect, it } from 'vitest'
import type { PatternFn } from '@score/pattern'
import { Bass303, createPart } from '../src/index.js'

const bar = (pattern: unknown, number: number): ReadonlyArray<number> =>
  Array.from({ length: 16 }, (_, step) => (pattern as PatternFn<number>)(step, number))
const written = createPart({ instrumentType: 'kick', _pattern: step => step === 1 ? 1 : 0 })

describe('patterns', () => {
  it('of plain hits keep the notes', () => {
    expect(Bass303().notes(['C3', 'E3']).pattern([1, 0, 1, 0])._notes).toEqual(['C3', 'E3'])
    expect(Bass303('A2').pattern([1, 0, 0, 0])._notes).toEqual(['A2'])
    expect(Bass303('A2').pattern(['C3', 0])._notes).toEqual(['C3'])
  })

  it('invert when they are functions or not set', () => {
    expect(bar(written.invert()._pattern, 0).map((hit, step) => hit === 0 ? step : -1).filter(step => step >= 0)).toEqual([1])
    expect(createPart({ instrumentType: 'kick' }).invert()._pattern).toEqual([0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1])
  })

  it('play forwards and then backwards in twice the time, so the bar line stays where it is', () => {
    expect(createPart({ instrumentType: 'kick', _pattern: [1, 0, 0, 1, 0, 0, 0, 0] }).palindrome()._pattern)
      .toEqual([1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1])
  })

  it('play forwards and then backwards when they are functions', () => {
    const mirrored = written.palindrome()._pattern
    expect([0, 1, 2, 3].map(number => bar(mirrored, number).indexOf(1))).toEqual([1, 14, 1, 14])
  })
})
