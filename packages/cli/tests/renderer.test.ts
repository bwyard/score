import { describe, expect, it } from 'vitest'
import { Bass303, Intro, Drop, Kick, Kick808, Sax, Song, SubSynth, Theremin, Track } from '@score/dsl'
import { renderSong } from '../src/renderer.js'
import { levels } from './levels.js'

const song = (...tracks: ReadonlyArray<unknown>) => Song({ bpm: 120, seed: 1, tracks: tracks as never })

describe('an exported song', () => {
  it.each([
    ['a drum written as a chain', Kick(4)],
    ['another drum model', Kick808(4)],
    ['a bass line', Bass303('A2').hits(0, 4, 8, 12)],
    ['a synth', SubSynth('A3').hits(0, 8)],
    ['a sax', Sax({ note: 'A3' })],
    ['a theremin', Theremin({ note: 'A3' })],
  ])('has %s in every bar', async (_name, part) => {
    const heard = await levels(song(part), 3)
    heard.forEach((level, bar) => { expect(level, `bar ${String(bar)}`).toBeGreaterThan(0.001) })
  })

  it('has a chained part inside Track()', async () => {
    expect((await levels(song(Track(Kick(4) as never)), 1))[0]).toBeGreaterThan(0.001)
  })

  it('follows the arrangement', async () => {
    const kick = Kick(4)
    const bass = Bass303('A2').hits(0, 8)
    const [intro = 0, drop = 0] = await levels(Song({
      bpm: 120, seed: 1, tracks: [kick, bass] as never,
      arrangement: [Intro(1, [bass] as never), Drop(1, [kick, bass] as never)],
    }), 2)
    const [alone = 0] = await levels(song(bass), 1)
    expect(intro).toBeCloseTo(alone, 4)
    expect(drop).toBeGreaterThan(intro * 1.2)
  })

  it('is the same every time', async () => {
    const once = async () => (await renderSong(song(Kick(4), SubSynth('A3').hits(0, 6)), { bars: 1, sampleRate: 22050 })).getChannelData(0)
    expect(await once()).toEqual(await once())
  })
})
