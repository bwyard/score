import { describe, it, expect } from 'vitest'
import { createOfflineContext } from '@score/core'
import type { ScoreAudioContext } from '@score/core'
import { useHarness } from '../utils/harness.js'
import { createHihat808 } from '../../src/drums/hihat808.js'
import { createKick808 } from '../../src/drums/kick808.js'
import { createSnare909 } from '../../src/drums/snare909.js'
import type { PercussionComponent } from '../../src/drums/kick808.js'
import { prerenderPercussion } from '../../src/drums/prerender.js'

const h = useHarness()
const SAMPLE_RATE = 44100

const renderHits = async (
  build: (context: ScoreAudioContext) => Promise<PercussionComponent> | PercussionComponent,
  times: readonly number[],
): Promise<Float32Array> => {
  const context = createOfflineContext({ length: SAMPLE_RATE * 2, sampleRate: SAMPLE_RATE, numberOfChannels: 1 })
  const drum = await build(context)
  drum.connect(context.destination)
  times.forEach(time => { drum.trigger(time) })
  return (await context.startRendering()).getChannelData(0)
}

const peakDifference = (a: Float32Array, b: Float32Array): number =>
  a.reduce((max, x, i) => Math.max(max, Math.abs(x - (b[i] ?? 0))), 0)

describe('prerenderPercussion', () => {
  it('plays one buffer source per hit and no oscillators', async () => {
    const context = h.mockContext()
    const hat = await prerenderPercussion(context, target => createHihat808(target), { maxSeconds: 1 })
    const oscillatorsBefore = context.createdOscillators.length
    hat.trigger(0)
    hat.trigger(0.25)
    expect(context.createdBufferSources.length).toBe(2)
    expect(context.createdOscillators.length).toBe(oscillatorsBefore)
  })

  it('starts each hit at the requested time', async () => {
    const context = h.mockContext()
    const hat = await prerenderPercussion(context, target => createHihat808(target), { maxSeconds: 1 })
    hat.trigger(1.5)
    expect(context.createdBufferSources[0]?.startCalls[0]?.time).toBe(1.5)
  })

  it('sounds the same as the live voice', async () => {
    const live = await renderHits(createKick808, [0, 0.5])
    const prerendered = await renderHits(
      context => prerenderPercussion(context, createKick808, { maxSeconds: 1 }), [0, 0.5],
    )
    expect(peakDifference(live, prerendered)).toBeLessThan(0.01)
  })

  it('cycles through variations so repeated noise hits differ', async () => {
    const at = (samples: Float32Array, second: number): Float32Array =>
      samples.slice(second * SAMPLE_RATE, (second + 0.4) * SAMPLE_RATE)
    const build = (variations: number) => (context: ScoreAudioContext) =>
      prerenderPercussion(context, target => createSnare909(target), { maxSeconds: 1, variations, seed: 7 })
    const varied = await renderHits(build(2), [0, 0.5, 1])
    expect(peakDifference(at(varied, 0), at(varied, 0.5))).toBeGreaterThan(0.05)
    expect(peakDifference(at(varied, 0), at(varied, 1))).toBeLessThan(0.001)
  })

  it('is reproducible from its seed', async () => {
    const build = (context: ScoreAudioContext): Promise<PercussionComponent> =>
      prerenderPercussion(context, target => createSnare909(target), { maxSeconds: 1, variations: 2, seed: 42 })
    expect(peakDifference(await renderHits(build, [0, 0.5]), await renderHits(build, [0, 0.5]))).toBe(0)
  })

  it('plays at the current time when no time is given', async () => {
    const context = h.mockContext()
    const kick = await prerenderPercussion(context, createKick808, { maxSeconds: 1 })
    kick.trigger()
    expect(context.createdBufferSources[0]?.startCalls[0]?.time).toBe(context.currentTime)
  })

  it('is silent after disconnect and dispose', async () => {
    const renderAfter = (stop: (drum: PercussionComponent) => void): Promise<Float32Array> =>
      renderHits(async context => {
        const drum = await prerenderPercussion(context, createKick808, { maxSeconds: 1 })
        return { ...drum, trigger: time => { drum.trigger(time); stop(drum) } }
      }, [0])
    const peak = (samples: Float32Array): number => samples.reduce((max, x) => Math.max(max, Math.abs(x)), 0)
    expect(peak(await renderAfter(() => {}))).toBeGreaterThan(0.1)
    expect(peak(await renderAfter(drum => { drum.disconnect() }))).toBe(0)
    expect(peak(await renderAfter(drum => { drum.dispose() }))).toBe(0)
  })
})
