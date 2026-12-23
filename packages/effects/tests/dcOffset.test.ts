import { describe, it, expect } from 'vitest'
import { createOfflineContext } from '@score/core'
import type { ScoreAudioContext, ScoreAudioNode } from '@score/core'
import { createDistortion, createSaturation } from '../src/index.js'

type Effect = { readonly input: ScoreAudioNode; readonly connect: (destination: ScoreAudioNode) => unknown }

const silenceThrough = async (build: (context: ScoreAudioContext) => Effect): Promise<number> => {
  const context = createOfflineContext({ length: 22050, numberOfChannels: 1 })
  const effect = build(context)
  const silent = context.createOscillator({ frequency: 440 })
  const mute = context.createGain({ gain: 0 })
  silent.connect(mute)
  mute.connect(effect.input)
  effect.connect(context.destination)
  silent.start(0)
  const samples = (await context.startRendering()).getChannelData(0)
  return Math.abs(samples[20000] ?? 0)
}

describe('waveshaping effects stay silent when fed silence', () => {
  it.each<readonly [string, (context: ScoreAudioContext) => Effect]>([
    ['soft distortion', c => createDistortion(c, { mode: 'soft', amount: 0.8, mix: 1 }) as unknown as Effect],
    ['hard distortion', c => createDistortion(c, { mode: 'hard', amount: 0.8, mix: 1 }) as unknown as Effect],
    ['saturation', c => createSaturation(c, { drive: 1 }) as unknown as Effect],
  ])('%s', async (_name, build) => {
    expect(await silenceThrough(build)).toBeLessThan(0.0001)
  })
})
