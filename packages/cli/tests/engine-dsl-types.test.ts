import { describe, it, expect } from 'vitest'
import { INSTRUMENT_REGISTRY } from '@score/instruments'
import {
  Bass303, Clap909, Cowbell808, FMSynth, HiHat, Hihat808, HihatOpen808, Kick, Kick808, Kick909,
  KickHardcore, KickHardstyle, Pad, Pluck, Rhodes, Snare, Snare909, SubSynth, SuperSaw, WobbleBass,
} from '@score/dsl'

const factories = {
  Bass303, Clap909, Cowbell808, FMSynth, HiHat, Hihat808, HihatOpen808, Kick, Kick808, Kick909,
  KickHardcore, KickHardstyle, Pad, Pluck, Rhodes, Snare, Snare909, SubSynth, SuperSaw, WobbleBass,
}

describe('DSL instruments', () => {
  it.each(Object.entries(factories))('%s is an instrument the engine can play', (_name, factory) => {
    expect(Object.keys(INSTRUMENT_REGISTRY)).toContain(factory().instrumentType)
  })
})
