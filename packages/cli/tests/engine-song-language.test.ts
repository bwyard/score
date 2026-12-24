import { describe, expect, it } from 'vitest'
import { Bass303, Drop, Hihat808, Intro, Kick, Song, SubSynth, Track } from '@score/dsl'
import { fadeLevel, isInRange, muteEnvelope } from '../src/gating.js'
import { levels, sidesPerBar } from './levels.js'

const SILENT = 1e-5
type Arrangement = ReturnType<typeof Song>['arrangement']
const song = (tracks: ReadonlyArray<unknown>, arrangement: Arrangement = []) =>
  Song({ bpm: 120, seed: 1, tracks: tracks as never, arrangement })
const line = () => SubSynth('A3').hits(0, 4, 8, 12)
const hear = async (...tracks: ReadonlyArray<unknown>): Promise<number> => (await levels(song(tracks), 1))[0] ?? 0

describe('.mute()', () => {
  it('holds through an arrangement that plays the track', async () => {
    const lead = line().mute()
    expect(Math.max(...await levels(song([lead], [Intro(1, [lead] as never), Drop(1, [lead] as never)]), 2))).toBeLessThan(SILENT)
  })

  it('holds with .fromBar()', async () => {
    expect(Math.max(...await levels(song([line().mute().fromBar(0)]), 2))).toBeLessThan(SILENT)
  })

  it('holds for a track in a choke group', async () => {
    expect(await hear(Hihat808(8).mute().chokeGroup('hats'))).toBeLessThan(SILENT)
  })
})

describe('.solo()', () => {
  it('holds through an arrangement', async () => {
    const lead = line().solo()
    const bass = Bass303('A2').hits(0, 8)
    const arranged = await levels(song([lead, bass], [Drop(2, [lead, bass] as never)]), 2)
    const alone = await levels(song([lead]), 2)
    arranged.forEach((level, bar) => { expect(level).toBeCloseTo(alone[bar] ?? 0, 4) })
  })
})

describe('.fromBar() and .untilBar()', () => {
  it('play the track at its usual level, and only in those bars', async () => {
    const usual = await levels(song([Kick(4)]), 4)
    const [before = 1, during = 0, , after = 1] = await levels(song([Kick(4).fromBar(1).untilBar(3)]), 4)
    expect(before).toBeLessThan(SILENT)
    expect(during).toBeCloseTo(usual[1] ?? 0, 4)
    expect(after).toBeLessThan((usual[3] ?? 0) / 10)
  })
})

describe('fades', () => {
  it('.fadeIn() works from the start of the song without .fromBar()', async () => {
    const usual = await levels(song([line()]), 4)
    const heard = await levels(song([line().fadeIn(3)]), 4)
    const share = heard.map((level, bar) => level / (usual[bar] ?? 1))
    expect(share[0]).toBeLessThan(0.3)
    expect(share[1]).toBeGreaterThan(share[0] ?? 1)
    expect(share[2]).toBeGreaterThan(share[1] ?? 1)
    expect(share[3]).toBeCloseTo(1, 2)
  })

  it('reach each bar at the level the bar gives', () => {
    const track = { _fromBar: 2, _untilBar: 10, _fadeInBars: 4, _fadeOutBars: 2 }
    expect([0, 2, 3, 6, 8, 9, 10].map(bar => fadeLevel(track, bar))).toEqual([0, 0, 0.25, 1, 1, 0.5, 0])
    expect(fadeLevel({ _fadeOutBars: 2 }, 5)).toBe(1)
    expect([1, 2, 9, 10].map(bar => isInRange(track, bar))).toEqual([false, true, true, false])
  })
})

describe('.chokeGroup()', () => {
  it('cuts the other track off, then lets it sound again', async () => {
    const long = () => SubSynth('A3').hits(0).decay(1.5).sustain(1).dur(1.8)
    const cutter = Hihat808().hits(4).volume(0)
    const free = await hear(long(), cutter)
    const [cut = 0, next = 0] = await levels(song([long().chokeGroup('a'), cutter.chokeGroup('a')]), 2)
    expect(cut).toBeLessThan(free * 0.75)
    expect(cut).toBeGreaterThan(free * 0.2)
    expect(next).toBeCloseTo(cut, 2)
  })
})

describe('Track()', () => {
  it('sets the level of a part', async () => {
    const usual = await hear(line())
    expect(await hear(Track(line() as never, { volume: 0.5 }))).toBeCloseTo(usual / 2, 4)
    expect(await hear(Track(line() as never, { volume: 1 }))).toBeCloseTo(usual, 4)
  })

  it('sets the position of a part', async () => {
    const [[left, right] = [0, 0]] = await sidesPerBar(song([Track(line() as never, { pan: 1 })]), 1)
    expect(right).toBeGreaterThan(left * 20)
  })

  it('mutes and solos a part', async () => {
    expect(await hear(Track(line() as never, { mute: true }))).toBeLessThan(SILENT)
    expect(await hear(Track(Kick(4) as never, { solo: true }), line())).toBeCloseTo(await hear(Kick(4)), 4)
  })

  it('is found by the arrangement', async () => {
    const lead = Track(line() as never)
    const [intro = 1, drop = 0] = await levels(song([lead, Kick(4)], [Intro(1, [Kick(4)] as never), Drop(1, [lead] as never)]), 2)
    expect(intro).toBeLessThan(SILENT)
    expect(drop).toBeGreaterThan(0.001)
  })
})

describe('muteEnvelope', () => {
  it('starts the arrangement again when it ends', () => {
    const [kick, bass] = [Kick(4), Bass303('A2')]
    const arrangement = [Intro(2, [bass] as never), Drop(1, [kick, bass] as never)]
    expect([0, 1, 2, 3, 5].map(bar => muteEnvelope(bar, arrangement, kick.id))).toEqual([true, true, false, true, false])
    expect(muteEnvelope(3, [], kick.id)).toBe(false)
  })
})
