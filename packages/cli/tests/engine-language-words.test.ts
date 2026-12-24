import { afterEach, describe, expect, it, vi } from 'vitest'
import { Bass303, HiHat, Kick, Pluck, Song, SubSynth, createPart } from '@score/dsl'
import { createScoreEngine, partToInstrumentDescriptor, volumeChange } from '../src/engine.js'
import { webAudioBackend } from '@score/core'
import { ARPEGGIOS } from '../src/arpeggio.js'
import { frequencyInScale } from '../src/pitch.js'
import { levels } from './levels.js'

type Part = Parameters<typeof partToInstrumentDescriptor>[0]
type Step = (step: number, bar: number, seed?: number) => unknown
const propsOf = (part: unknown) => partToInstrumentDescriptor(part as Part).props as Record<string, unknown>
const stepsOf = (part: unknown, bar = 0, count = 4): ReadonlyArray<unknown> => {
  const pattern = propsOf(part)['pattern']
  return Array.from({ length: count }, (_, step) =>
    Array.isArray(pattern) ? pattern[(bar * 16 + step) % pattern.length] as unknown : (pattern as Step)(step, bar))
}
const song = (tracks: ReadonlyArray<unknown>, seed = 1) => Song({ bpm: 120, seed, tracks: tracks as never })
const hear = async (...tracks: ReadonlyArray<unknown>): Promise<number> => (await levels(song(tracks), 1))[0] ?? 0
/** An engine that opens no sound card, because CI has none. */
const silentEngine = (definition: ReturnType<typeof song>) =>
  createScoreEngine(definition, { context: webAudioBackend.createContext({ seed: 1, offline: { numberOfChannels: 2, length: 1 } }) })
const from = (pattern: unknown) => createPart({ instrumentType: 'kick', _pattern: pattern as never })

afterEach(() => { vi.restoreAllMocks() })

describe('.apply()', () => {
  it('is asked again in every bar', () => {
    const part = from([1, 0, 0, 0]).apply((pattern, { bar }) => bar === 2 ? pattern.map(() => 1) : pattern)
    expect([0, 1, 2].map(bar => stepsOf(part, bar))).toEqual([[1, 0, 0, 0], [1, 0, 0, 0], [1, 1, 1, 1]])
  })

  it('gets the bar of a pattern that is a function', () => {
    const seen = vi.fn((pattern: number[]) => pattern.map(hit => 1 - hit))
    expect(stepsOf(from((step: number) => step === 0 ? 1 : 0).apply(seen))).toEqual([0, 1, 1, 1])
    expect(seen.mock.calls[0]?.[0]).toHaveLength(16)
  })

  it('gets the seed of its part', () => {
    const seen = vi.fn((pattern: number[]) => pattern)
    stepsOf(from([1, 0]).seed(9).apply(seen))
    expect(seen).toHaveBeenCalledWith([1, 0], { bar: 0, bpm: 120, steps: 2, seed: 9 })
  })

  it('keeps a pattern of another length going over the bar line', () => {
    const part = from([1, 0, 0]).apply(pattern => pattern)
    expect(stepsOf(part, 1)).toEqual([0, 0, 1, 0])
  })
})

describe('.mapNotes()', () => {
  it('is asked again in every bar', () => {
    const part = SubSynth().notes(['C3', 'E3']).hits(0, 1, { of: 4 })
      .mapNotes((notes, { bar }) => bar % 2 === 0 ? notes : [...notes].reverse())
    expect([0, 1].map(bar => stepsOf(part, bar, 2))).toEqual([['C3', 'E3'], ['E3', 'C3']])
  })
})

describe('.phase() and .repeat()', () => {
  const written = (step: number) => step === 4 ? 1 : 0

  it('.phase() starts later in the pattern, also when that is a function', () => {
    expect(stepsOf(from([1, 0, 0, 0]).phase(0.25))).toEqual([0, 0, 0, 1])
    expect(stepsOf(from(written).phase(0.25))).toEqual([1, 0, 0, 0])
  })

  it('.repeat() plays the pattern that many times in its own time', () => {
    expect(stepsOf(from([1, 0, 0, 0, 0, 0, 0, 0]).repeat(2), 0, 8)).toEqual([1, 0, 0, 0, 1, 0, 0, 0])
    expect(stepsOf(from(written).repeat(2), 0, 16).flatMap((hit, step) => hit === 1 ? [step] : [])).toEqual([2, 10])
  })
})

describe('effects do what they are asked', () => {
  const line = () => SubSynth('A3').hits(0, 4, 8, 12)

  it('.distortion() and .reverb() follow their amount', async () => {
    expect(await hear(line().distortion(0.9))).not.toBeCloseTo(await hear(line().distortion(0.1)), 4)
    expect(await hear(line().reverb(0.9))).not.toBeCloseTo(await hear(line().reverb(0.1)), 4)
  })

  it('.widen() never makes the sound narrower', () => {
    const [effect] = propsOf(line().widen(0.8))['effects'] as ReadonlyArray<{ props: { width: number } }>
    expect(effect?.props.width).toBeCloseTo(1.8)
  })

  it.each([['8n', 0.25], ['4n', 0.5], ['8t', 1 / 6], ['8n.', 0.375], ['1/8d', 0.375], ['1/4', 0.5]])('.delay(%s) follows the tempo', async (time, seconds) => {
    expect(await hear(line().delay(time, 0.5))).toBeCloseTo(await hear(line().delay(seconds, 0.5)), 5)
  })

  it('.delay() says so when the time is no note length', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const effect = { _type: 'EffectDescriptor', effectType: 'delay', props: { time: 'soon' } } as const
    await silentEngine(song([createPart({ instrumentType: 'kick', _effects: [effect] })]))
    expect(error.mock.calls.flat().join(' ')).toContain('soon')
  })

  it('.eq() changes the lows', async () => {
    const low = () => SubSynth('A1').hits(0, 8)
    expect(await hear(low().eq(-24, 0, 0))).toBeLessThan(0.7 * await hear(low()))
  })

  it.each([['drums', () => HiHat(8)], ['a pluck', () => Pluck('A4')]])('.filter() works on %s', async (_name, part) => {
    expect(await hear((part()).filter(100))).toBeLessThan(0.5 * await hear(part()))
  })

  it('.filter() is not applied twice to a synth that has a filter', () => {
    expect(propsOf(line().filter(800))['effects']).toBeUndefined()
  })
})

describe('.seed()', () => {
  it('gives a part its own chances, whatever the song has', async () => {
    const kicks = (seed: number) => Kick(16).degrade(0.5).seed(seed)
    const [one, same, other] = [await levels(song([kicks(5)], 1), 2), await levels(song([kicks(5)], 2), 2), await levels(song([kicks(6)], 1), 2)]
    same.forEach((level, bar) => { expect(level).toBeCloseTo(one[bar] ?? 0, 6) })
    expect(other).not.toEqual(one)
  })
})

describe('.scale()', () => {
  it('knows more than major and minor, in every octave', () => {
    const key = { name: 'dorian', root: 'D' }
    // F# is not in D dorian. F and G are.
    expect(frequencyInScale(369, key)).toBeCloseTo(349.23, 1)
    expect(frequencyInScale(4 * 1479, key)).toBeCloseTo(8 * 698.46, 0)
    expect(frequencyInScale(440, key)).toBeCloseTo(440, 6)
  })
})

describe('arpeggios', () => {
  const play = (mode: string, length: number, count: number) =>
    Array.from({ length: count }, (_, i) => ARPEGGIOS[mode]?.(i, length, 1))

  it('go up, down and back again', () => {
    expect(play('up', 3, 5)).toEqual([0, 1, 2, 0, 1])
    expect(play('down', 3, 5)).toEqual([2, 1, 0, 2, 1])
    expect(play('pingpong', 3, 6)).toEqual([0, 1, 2, 1, 0, 1])
    expect(play('pingpong', 1, 3)).toEqual([0, 0, 0])
  })

  it('pick every note at random, the same ones every time', () => {
    const picked = play('random', 4, 64)
    expect(new Set(picked)).toEqual(new Set([0, 1, 2, 3]))
    expect(play('random', 4, 64)).toEqual(picked)
  })

  it.each(['up', 'down', 'pingpong', 'random'] as const)('%s sounds', async mode => {
    expect(await hear(createPart({ instrumentType: 'arp', props: { notes: ['A3', 'C4', 'E4'], mode } }))).toBeGreaterThan(0.001)
  })

  it('play the notes they are given later', () => {
    const arp = createPart({ instrumentType: 'arp', props: { notes: ['A3'] }, _notes: ['A3'] })
    expect(propsOf(arp.notes(['C4', 'E4']))['notes']).toEqual(['C4', 'E4'])
    const part = arp.mapNotes((notes, { bar }) => bar === 0 ? notes : ['C4'])
    expect((propsOf(part)['notesIn'] as (bar: number) => unknown)(1)).toEqual(['C4'])
  })
})

describe('words the engine cannot play yet', () => {
  it('are named once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const lead = Bass303('A2').send('hall').duckWith('kick').wobble(2)
    await silentEngine(song([lead.layer(Kick(4) as never), Kick(4)]))
    const said = warn.mock.calls.flat().join('\n')
    for (const word of ['send', 'sidechain', 'layer', 'modulation']) expect(said).toContain(word)
    expect(warn).toHaveBeenCalledTimes(1)
  })
})

describe('the running engine', () => {
  it('counts the steps of patterns that are functions', async () => {
    expect((await silentEngine(song([Kick(4).fast(2)]))).stepCount).toBe(16)
    expect((await silentEngine(song([from([1, 0, 0])]))).stepCount).toBe(8)
  })

  it('changes a track by as much as its volume was edited', () => {
    const drum = (volume?: number) => partToInstrumentDescriptor(createPart({ instrumentType: 'kick', ...(volume === undefined ? {} : { _volume: volume }) }))
    const synth = (volume: number) => partToInstrumentDescriptor(SubSynth('A3').volume(volume) as Part)
    expect(volumeChange(drum(0.8), drum(0.4))).toBeCloseTo(0.5)
    expect(volumeChange(synth(0.2), synth(0.6))).toBeCloseTo(3)
    expect([volumeChange(drum(), drum(0.4)), volumeChange(drum(0), drum(1)), volumeChange(drum(1), drum())]).toEqual([1, 1, 1])
  })
})
