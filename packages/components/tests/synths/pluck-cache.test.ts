import { describe, expect, it, vi } from 'vitest'
import { createOfflineContext } from '@score/core'
import { createPluck } from '../../src/synths/pluck.js'

describe('a string that is plucked again', () => {
  it('is worked out once, and again for another pitch', () => {
    const context = createOfflineContext({ length: 1000 })
    const made = vi.spyOn(context, 'createBuffer')
    for (const frequency of [110, 110, 220, 110]) createPluck(context, { frequency }).noteOn(0)
    expect(made).toHaveBeenCalledTimes(2)
  })

  it('does not fill the memory', () => {
    const context = createOfflineContext({ length: 1000 })
    const made = vi.spyOn(context, 'createBuffer')
    const pluck = (frequency: number) => { createPluck(context, { frequency, feedback: 0.5 }).noteOn(0) }
    Array.from({ length: 65 }, (_, i) => 1000 + i).forEach(pluck)
    pluck(1064)
    expect(made).toHaveBeenCalledTimes(65)
    pluck(1000)
    expect(made).toHaveBeenCalledTimes(66)
  })
})
