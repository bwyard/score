import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Arp, HihatOpen808, Hihat808, Kick, Song, SubSynth, Synth, Theremin, createPart } from '@score/dsl'
import { createOfflineContext, webAudioBackend } from '@score/core'
import { createScoreEngine, partToInstrumentDescriptor } from '../src/engine.js'
import { levels } from './levels.js'

const { BaseAudioContext: AnyContext } = createRequire(new URL('../../core/package.json', import.meta.url))('node-web-audio-api') as { readonly BaseAudioContext: { readonly prototype: { readonly currentTime: number } } }
const SILENT = 1e-5
const SAMPLE_RATE = 22050
type Part = Parameters<typeof partToInstrumentDescriptor>[0]
type Step = (step: number, bar: number) => unknown
type Engine = Awaited<ReturnType<typeof createScoreEngine>>

const song = (...tracks: ReadonlyArray<unknown>) => Song({ bpm: 120, seed: 1, tracks: tracks as never })
const silentContext = () => webAudioBackend.createContext({ seed: 1, offline: { numberOfChannels: 2, length: 1 } })
const build = (...tracks: ReadonlyArray<unknown>) => createScoreEngine(song(...tracks), { context: silentContext() })
const patternOf = (part: unknown) => (partToInstrumentDescriptor(part as Part).props as { readonly pattern?: unknown }).pattern
const barOf = (part: unknown, bar: number, count = 4) => {
  const pattern = patternOf(part) as Step
  return Array.from({ length: count }, (_, step) => pattern(step, bar))
}

const rms = (samples: Float32Array): number => Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length)

type Hand = readonly [seconds: number, touch: (engine: Engine) => void]

/** Loudness of every 16th at 120 bpm, of a song that starts at some bar and that hands touch while it plays. */
const played = async (tracks: ReadonlyArray<unknown>, { seconds, bar = 0, hands = [] }: { readonly seconds: number; readonly bar?: number; readonly hands?: ReadonlyArray<Hand> }): Promise<ReadonlyArray<number>> => {
  vi.useFakeTimers()
  const now = { time: 0 }
  const offline = createOfflineContext({ length: seconds * SAMPLE_RATE, sampleRate: SAMPLE_RATE })
  // An offline context stands still until it renders, so the time that passes is written here.
  vi.spyOn(AnyContext.prototype, 'currentTime', 'get').mockImplementation(() => now.time)
  const engine = await createScoreEngine(song(...tracks), { context: offline })
  engine.start({ time: 0, bar })
  Array.from({ length: Math.round((seconds - 0.1) / 0.02) }, (_, i) => (i + 1) * 0.02).forEach(time => {
    now.time = time
    hands.filter(([at]) => Math.abs(at - time) < 0.01).forEach(([, touch]) => { touch(engine) })
    vi.advanceTimersByTime(25)
  })
  vi.useRealTimers()
  const samples = (await offline.startRendering()).getChannelData(0)
  engine.dispose()
  const length = 0.125 * SAMPLE_RATE
  return Array.from({ length: Math.floor(samples.length / length) }, (_, i) => rms(samples.slice(Math.round(i * length), Math.round((i + 1) * length))))
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('a function in the song that goes wrong', () => {
  const broken = () => { throw new Error('p.mpa is not a function') }

  it.each([
    ['.apply()', () => Kick(4).apply(broken)],
    ['.apply() without a list', () => Kick(4).apply(() => undefined as never)],
    ['.mapNotes()', () => SubSynth().notes(['C3']).hits(0).mapNotes(broken)],
    ['.every()', () => Kick(4).every(2, broken)],
    ['a pattern', () => createPart({ instrumentType: 'kick', _pattern: broken })],
  ])('is found while the song loads: %s', async (_name, part) => {
    await expect((async () => build(part()))()).rejects.toThrow()
  })

  it('that only fails later leaves its bar as it was written, and says so once', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const usual = await levels(song(Kick(4)), 3)
    const heard = await levels(song(Kick(4).apply((pattern, { bar }) => bar === 0 ? pattern : broken())), 3)
    heard.forEach((level, bar) => { expect(level).toBeCloseTo(usual[bar] ?? 0, 4) })
    expect(said).toHaveBeenCalledTimes(1)
    expect(said.mock.calls.flat().join(' ')).toContain('.apply()')
  })

  it('is asked once for each bar', () => {
    const change = vi.fn((pattern: number[]) => pattern)
    const part = SubSynth().notes(['C3']).hits(0, 4).apply(change)
    barOf(part.mapNotes(notes => notes), 1, 16)
    expect(change.mock.calls.filter(call => (call as ReadonlyArray<unknown>)[1] === undefined ? false : ((call as ReadonlyArray<unknown>)[1] as { readonly bar: number }).bar === 1)).toHaveLength(1)
  })
})

describe('.mapNotes()', () => {
  it('that gives no notes is a rest', async () => {
    const lead = SubSynth().notes(['A3']).hits(0, 4, 8, 12).release(0.02)
    const [first = 1, second = 0] = await levels(song(lead.mapNotes((notes, { bar }) => bar === 0 ? [] : notes)), 2)
    expect(first).toBeLessThan(SILENT)
    expect(second).toBeGreaterThan(0.001)
  })

  it('works on an arpeggio that starts without notes', async () => {
    const [first = 1, second = 0] = await levels(song(createPart({ instrumentType: 'arp', props: { notes: ['A3'] }, _notes: ['A3'] }).mapNotes((notes, { bar }) => bar === 0 ? [] : notes)), 2)
    expect(first).toBeLessThan(SILENT)
    expect(second).toBeGreaterThan(0.001)
  })

  it('is asked in every bar, also without a rhythm', () => {
    const part = SubSynth().notes(['C3', 'E3', 'G3']).mapNotes((notes, { bar }) => bar % 2 === 0 ? notes : [...notes].reverse())
    expect(barOf(part, 0)).toEqual(['C3', 'E3', 'G3', 'C3'])
    expect(barOf(part, 2, 3)).toEqual(['G3', 'C3', 'E3'])
    // Bar 1 starts at step 16, the second of three.
    expect(barOf(part, 1, 3)).toEqual(['E3', 'C3', 'G3'])
  })
})

describe('an arpeggio', () => {
  it.each([1, 3])('plays the same bar wherever the song starts, with a stutter of %d', async times => {
    const arp = () => createPart({ instrumentType: 'arp', props: { notes: ['A2', 'A4', 'A6'] }, _notes: ['A2', 'A4', 'A6'] }).hits(0, 4, 8, 12, 13).stutter(times)
    const whole = await played([arp()], { seconds: 4 })
    const late = await played([arp()], { seconds: 2, bar: 1 })
    late.slice(1).forEach((level, i) => { expect(level).toBeCloseTo(whole[17 + i] ?? 0, 3) })
  })
})

describe('.chokeGroup()', () => {
  const closed = () => Hihat808().hits(4).volume(0).chokeGroup('hats')
  const open = () => HihatOpen808().hits(0, 4, 8, 12).chokeGroup('hats')

  it('lets tracks that hit together sound together, in any order', async () => {
    const hits = (levels: ReadonlyArray<number>) => [0, 4, 8, 12].map(step => levels[step] ?? 0)
    const alone = hits(await played([open()], { seconds: 2 }))
    for (const tracks of [[closed(), open()], [open(), closed()]]) {
      hits(await played(tracks, { seconds: 2 })).forEach((level, i) => { expect(level).toBeGreaterThan(0.8 * (alone[i] ?? 1)) })
    }
  })

  it('does not listen to tracks that a solo silences', async () => {
    const long = () => HihatOpen808().hits(0).chokeGroup('hats')
    const alone = await played([long()], { seconds: 1 })
    const solo = await played([Hihat808().hits(1).chokeGroup('hats'), long().solo()], { seconds: 1 })
    solo.slice(0, 4).forEach((level, i) => { expect(level).toBeCloseTo(alone[i] ?? 0, 3) })
  })
})

describe('hands on a song that plays', () => {
  it('a mute just before a bar holds', async () => {
    const heard = await played([Kick(4).fromBar(1)], { seconds: 4, hands: [[1.96, engine => { engine.patch({ tracks: [{ index: 0, mute: true }] }) }]] })
    expect(Math.max(...heard.slice(17))).toBeLessThan(SILENT)
  })

  it('a volume holds through a fade', async () => {
    const heard = await played([Kick(4).untilBar(3).fadeOut(2)], { seconds: 6, hands: [[0.5, engine => { engine.patch({ tracks: [{ index: 0, volume: 0 }] }) }]] })
    expect(Math.max(...heard.slice(6))).toBeLessThan(SILENT)
  })

  it('a new tempo moves an echo that is a note long', async () => {
    const echo = (bpm?: number) => played([Kick().hits(0).delay('4n', 0)], { seconds: 1.9, hands: bpm === undefined ? [] : [[0.02, engine => { engine.patch({ bpm }) }]] })
    const [slow, fast] = [await echo(), await echo(240)]
    // A quarter note is 0.5 s at 120 and 0.25 s at 240.
    expect(slow[2]).toBeLessThan((slow[4] ?? 0) / 4)
    expect(fast[2]).toBeGreaterThan((slow[2] ?? 0) * 4)
  })
})

describe('an echo', () => {
  it('can be longer than five seconds', async () => {
    // Hits on every bar of 2 s, so the hit at 0 is heard again at 5.5 s.
    const heard = await played([Kick().hits(0).delay(5.5, 0)], { seconds: 6 })
    expect(heard[43]).toBeLessThan(SILENT)
    expect(heard[44]).toBeGreaterThan(0.01)
  })
})

describe('a track that has left', () => {
  it('leaves nothing of its next hit', async () => {
    const heard = await played([Kick(4).untilBar(1)], { seconds: 4 })
    expect(heard[12]).toBeGreaterThan(0.01)
    expect(Math.max(...heard.slice(16))).toBeLessThan(SILENT)
  })
})

describe('a drum', () => {
  it('sounds the same wherever it starts', async () => {
    // On a sample, and between two of them.
    const at = async (step: number) => (await levels(song(HihatOpen808().hits(step)), 1))[0] ?? 0
    expect(await at(1)).toBeCloseTo(await at(4), 4)
  })
})

describe('instruments with their settings after the name', () => {
  it('take commands', () => {
    expect(Synth('sine', 'C3').notes(['C3']).volume(0.5)._volume).toBe(0.5)
    expect(Arp(['C4', 'E4']).volume(0.5)._notes).toEqual(['C4', 'E4'])
    expect(Theremin('A4').volume(0.4)._volume).toBe(0.4)
  })

  it('still take one object', () => {
    expect(Synth({ wave: 'sine' })).toMatchObject({ _type: 'InstrumentDescriptor', props: { wave: 'sine' } })
    expect(Arp({ notes: ['C4'] })).toMatchObject({ _type: 'InstrumentDescriptor', props: { notes: ['C4'] } })
  })
})
