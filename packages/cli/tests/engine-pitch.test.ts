import { describe, expect, it } from 'vitest'
import { Bass303, FMSynth, Kick, Pad, SubSynth, SuperSaw } from '@score/dsl'
import { partToInstrumentDescriptor } from '../src/engine.js'

type Part = Parameters<typeof partToInstrumentDescriptor>[0]
const propsOf = (part: unknown) => partToInstrumentDescriptor(part as Part).props as Record<string, unknown>
type StepFn = (step: number, bar: number) => unknown

describe('chained patterns keep their pitch', () => {
  it('plays the part’s note on every hit', () => {
    expect(propsOf(Bass303('A2').hits(0, 2, { of: 4 }))['pattern']).toEqual(['A2', 0, 'A2', 0])
  })

  it('takes several notes in turn', () => {
    expect(propsOf(SubSynth().hits(0, 1, 3, { of: 4 }).notes(['C3', 'E3']))['pattern']).toEqual(['C3', 'E3', 0, 'C3'])
  })

  it('restores a mixed pattern', () => {
    expect(propsOf(Bass303().pattern(['A2', 0, 'D3', 0]))['pattern']).toEqual(['A2', 0, 'D3', 0])
  })

  it('works through function patterns such as .fast()', () => {
    const pattern = propsOf(Bass303().pattern(['A2', 0, 'D3', 0]).fast(1))['pattern'] as StepFn
    expect([0, 1, 2, 3].map(step => pattern(step, 0))).toEqual(['A2', 0, 'D3', 0])
  })

  it('leaves drum patterns alone', () => {
    expect(propsOf(Kick(4).note('C3'))['pattern']).toEqual(Kick(4)._pattern)
  })
})

describe('chained envelopes reach the voice', () => {
  it.each([
    ['Pad',      Pad('A3').attack(0.4),      { adsr: { attack: 0.4 } }],
    ['SubSynth', SubSynth('A3').decay(0.4),  { adsr: { decay: 0.4 } }],
    ['FMSynth',  FMSynth('A3').release(0.4), { ampAdsr: { release: 0.4 } }],
    ['Bass303',  Bass303('A2').decay(0.4),   { ampAdsr: { decay: 0.4 } }],
    ['SuperSaw', SuperSaw('A3').attack(0.4), { attack: 0.4 }],
  ])('%s', (_name, part, expected) => { expect(propsOf(part)).toMatchObject(expected) })
})

describe('drums written with props', () => {
  it('keep their pattern, volume and settings', () => {
    const kick = Kick({ pattern: [1, 0, 0, 0], volume: 0.9, synth: { frequency: 65 } })
    expect(propsOf(kick)).toMatchObject({ pattern: [1, 0, 0, 0], volume: 0.9, synth: { frequency: 65 } })
  })
})
