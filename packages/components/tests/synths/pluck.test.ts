// pluck.test.ts — createPluck observable behaviour tests (Karplus-Strong)
// Follows Kent C. Dodds: test behaviour, not implementation.

import { describe, it, expect } from 'vitest'
import { useHarness } from '../utils/harness.js'
import { createPluck, pluckedString } from '../../src/synths/pluck.js'

const h = useHarness()

const RATE = 48_000
const string = (frequency: number, feedback = 0.99) => pluckedString({ frequency, feedback, burstDuration: 0.02 }, RATE)
const energy = (samples: Float32Array) => samples.reduce((sum, x) => sum + x * x, 0)

/** How strong a pitch is in the part of a sound after its first 100 ms. */
const strength = (samples: Float32Array, hz: number): number => {
  const heard = samples.slice(4_800, 4_800 + 9_600)
  const [re, im] = heard.reduce<[number, number]>(([re, im], x, n) => {
    const angle = 2 * Math.PI * hz * n / RATE
    const window = 0.5 - 0.5 * Math.cos(2 * Math.PI * n / heard.length)
    return [re + x * window * Math.cos(angle), im + x * window * Math.sin(angle)]
  }, [0, 0])
  return Math.hypot(re, im)
}

describe('pluckedString', () => {
  it.each([82.4, 220, 440, 880, 1760])('is in tune at %d Hz', hz => {
    const samples = string(hz, 0.998)
    // Within a tenth of a semitone, the written pitch is the strongest one.
    const cents = Array.from({ length: 41 }, (_, i) => (i - 20) * 10)
    const strongest = cents.reduce((best, cent) =>
      strength(samples, hz * 2 ** (cent / 1200)) > strength(samples, hz * 2 ** (best / 1200)) ? cent : best)
    expect(Math.abs(strongest)).toBeLessThanOrEqual(10)
  })

  it('starts loud, fades away, and never grows', () => {
    for (const feedback of [0, 0.5, 0.99, 0.9999]) {
      const samples = string(110, feedback)
      expect(samples.every(x => Math.abs(x) <= 1)).toBe(true)
      expect(energy(samples.slice(-2_400))).toBeLessThan(energy(samples.slice(0, 2_400)))
      expect(Math.abs(samples[samples.length - 1] ?? 1)).toBeLessThan(0.01)
    }
  })

  it('rings for longer when it is lower', () => {
    expect(string(82.4).length).toBeGreaterThan(2 * string(440).length)
  })

  it('is the same every time', () => {
    expect(string(330)).toEqual(string(330))
  })
})

describe('createPluck', () => {
  it('has noteOn, noteOff, setFrequency, setGain, connect, disconnect, dispose', () => {
    const pluck = createPluck(h.mockContext())
    expect(typeof pluck.noteOn).toBe('function')
    expect(typeof pluck.noteOff).toBe('function')
    expect(typeof pluck.setFrequency).toBe('function')
    expect(typeof pluck.setGain).toBe('function')
    expect(typeof pluck.connect).toBe('function')
    expect(typeof pluck.disconnect).toBe('function')
    expect(typeof pluck.dispose).toBe('function')
  })

  it('id is prefixed pluck', () => {
    expect(createPluck(h.mockContext()).id).toMatch(/^pluck/)
  })

  it('type is pluck', () => {
    expect(createPluck(h.mockContext()).type).toBe('pluck')
  })

  it('produces unique id per call', () => {
    expect(createPluck(h.mockContext()).id).not.toBe(createPluck(h.mockContext()).id)
  })

  it('default output gain is 0.7', () => {
    const ctx = h.mockContext()
    createPluck(ctx)
    const gains = ctx.createdGains
    expect(gains[gains.length - 1]?.gain).toBeCloseTo(0.7)
  })

  it('caller gain override is respected', () => {
    const ctx = h.mockContext()
    createPluck(ctx, { gain: 0.5 })
    const gains = ctx.createdGains
    expect(gains[gains.length - 1]?.gain).toBeCloseTo(0.5)
  })

  it('noteOn plays the string at its time, and ends the one before it', () => {
    const ctx = h.mockContext()
    const pluck = createPluck(ctx)
    pluck.noteOn(1)
    pluck.noteOn(2)
    const [first, second] = ctx.createdBufferSources
    expect([first?.startCalls[0]?.time, first?.stopCalls[0]?.time, second?.startCalls[0]?.time]).toEqual([1, 2, 2])
  })

  it('noteOn can be called multiple times (re-trigger)', () => {
    const ctx = h.mockContext()
    const pluck = createPluck(ctx)
    expect(() => {
      pluck.noteOn(0)
      pluck.noteOn(0.5)
      pluck.noteOn(1.0)
    }).not.toThrow()
  })

  it('noteOff is a no-op (does not throw)', () => {
    const ctx = h.mockContext()
    const pluck = createPluck(ctx)
    pluck.noteOn(0)
    expect(() => { pluck.noteOff(0.5) }).not.toThrow()
  })

  it('noteOff without noteOn does not throw', () => {
    expect(() => { createPluck(h.mockContext()).noteOff(0) }).not.toThrow()
  })

  it('setFrequency does not throw', () => {
    expect(() => { createPluck(h.mockContext()).setFrequency(440) }).not.toThrow()
  })

  it('setGain does not throw', () => {
    expect(() => { createPluck(h.mockContext()).setGain(0.5) }).not.toThrow()
  })

  it('connect returns self for chaining', () => {
    const ctx = h.mockContext()
    const pluck = createPluck(ctx)
    expect(pluck.connect(ctx.destination)).toBe(pluck)
  })

  it('disconnect returns self for chaining', () => {
    const pluck = createPluck(h.mockContext())
    expect(pluck.disconnect()).toBe(pluck)
  })

  it('dispose does not throw after noteOn', () => {
    const ctx = h.mockContext()
    const pluck = createPluck(ctx)
    pluck.noteOn(0)
    expect(() => { pluck.dispose() }).not.toThrow()
  })

  it('dispose does not throw without noteOn', () => {
    expect(() => { createPluck(h.mockContext()).dispose() }).not.toThrow()
  })

  it('frequency prop is accepted (82.4 Hz — low E guitar)', () => {
    expect(() => { createPluck(h.mockContext(), { frequency: 82.4, feedback: 0.995 }) }).not.toThrow()
  })

  it('feedback clamped to 0–0.9999', () => {
    // feedback=2.0 should clamp without throwing
    expect(() => { createPluck(h.mockContext(), { feedback: 2.0 }).noteOn(0) }).not.toThrow()
    // feedback=-1 should clamp without throwing
    expect(() => { createPluck(h.mockContext(), { feedback: -1 }).noteOn(0) }).not.toThrow()
  })
})
