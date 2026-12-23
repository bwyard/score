import { describe, it, expect } from 'vitest'
import { createOfflineContext } from '@score/core'
import type { ScoreAudioContext } from '@score/core'
import type { PercussionComponent } from '../../src/drums/kick808.js'
import { createKick808 } from '../../src/drums/kick808.js'
import { createKick909 } from '../../src/drums/kick909.js'
import { createHihat808, createHihatOpen808 } from '../../src/drums/hihat808.js'
import { createSnare909 } from '../../src/drums/snare909.js'
import { createClap909 } from '../../src/drums/clap909.js'
import { createCowbell808 } from '../../src/drums/cowbell808.js'
import { createKickHardstyle } from '../../src/drums/kickHardstyle.js'
import { createKickHardcore } from '../../src/drums/kickHardcore.js'

const SAMPLE_RATE = 44100
type Factory = (context: ScoreAudioContext) => Pick<PercussionComponent, 'trigger' | 'connect'>

const renderHit = async (factory: Factory): Promise<Float32Array> => {
  const context = createOfflineContext({ length: SAMPLE_RATE, sampleRate: SAMPLE_RATE, numberOfChannels: 1 })
  const drum = factory(context)
  drum.connect(context.destination)
  drum.trigger(0)
  return (await context.startRendering()).getChannelData(0)
}

const rms = (samples: Float32Array): number =>
  Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length)

const brightness = (samples: Float32Array): number =>
  rms(samples.map((x, i) => x - (samples[i - 1] ?? 0))) / rms(samples)

const DRUMS: ReadonlyArray<readonly [string, Factory]> = [
  ['kick808', createKick808],
  ['kick909', createKick909],
  ['hihat808', createHihat808],
  ['hihatopen808', createHihatOpen808],
  ['snare909', createSnare909],
  ['clap909', createClap909],
  ['cowbell808', createCowbell808],
  ['kickHardstyle', createKickHardstyle],
  ['kickHardcore', createKickHardcore],
]

describe('drum voices through the real backend', () => {
  it.each(DRUMS)('%s makes sound', async (_name, factory) => {
    expect(rms(await renderHit(factory))).toBeGreaterThan(0.001)
  })

  it('snare909 noise is audible over its tone', async () => {
    const full = await renderHit(createSnare909)
    const toneOnly = await renderHit(context => createSnare909(context, { toneNoiseRatio: 1 }))
    expect(brightness(full)).toBeGreaterThan(brightness(toneOnly) * 2)
  })

  it.each<readonly [string, Factory, Factory]>([
    ['kick808', c => createKick808(c, { decay: 0.1, gain: 0.5 }), c => createKick808(c, { decay: 0.8, gain: 0.5 })],
    ['kick909', c => createKick909(c, { decay: 0.1, clickLevel: 0 }), c => createKick909(c, { decay: 0.8, clickLevel: 0 })],
    ['hihat808', c => createHihat808(c, { decay: 0.03 }), c => createHihat808(c, { decay: 0.4 })],
    ['snare909', c => createSnare909(c, { toneDecay: 0.05, noiseDecay: 0.05 }), c => createSnare909(c, { toneDecay: 0.4, noiseDecay: 0.6 })],
    ['clap909', c => createClap909(c, { snap: 1, tone: 1500 }), c => createClap909(c, { snap: 0, tone: 1500 })],
    ['cowbell808', c => createCowbell808(c, { decay: 0.05 }), c => createCowbell808(c, { decay: 0.6 })],
    ['kickHardstyle', c => createKickHardstyle(c, { decay: 0.1 }), c => createKickHardstyle(c, { decay: 0.5 })],
    ['kickHardcore', c => createKickHardcore(c, { decay: 0.1 }), c => createKickHardcore(c, { decay: 0.6 })],
  ])('%s rings longer with a longer decay', async (_name, short, long) => {
    const end = (samples: Float32Array): number =>
      samples.reduce((last, x, i) => (Math.abs(x) > 0.001 ? i : last), 0)
    expect(end(await renderHit(long))).toBeGreaterThan(end(await renderHit(short)) * 1.2)
  })

  it.each(DRUMS)('%s keeps its earlier hits when triggered again', async (_name, factory) => {
    const context = createOfflineContext({ length: SAMPLE_RATE, sampleRate: SAMPLE_RATE, numberOfChannels: 1 })
    const drum = factory(context)
    drum.connect(context.destination)
    drum.trigger(0)
    drum.trigger(0.5)
    const samples = (await context.startRendering()).getChannelData(0)
    expect(rms(samples.slice(0, 2000))).toBeGreaterThan(0.001)
    expect(rms(samples.slice(SAMPLE_RATE / 2, SAMPLE_RATE / 2 + 2000))).toBeGreaterThan(0.001)
  })
})
