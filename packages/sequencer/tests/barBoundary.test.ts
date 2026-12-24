import { describe, it, expect } from 'vitest'
import { createTransport } from '../src/transport.js'
import { createStepSequencer } from '../src/stepSequencer.js'

const TICK = 60 / 120 / 4

describe('bar boundary', () => {
  it('fires the bar event at the same time as the first step of that bar', async () => {
    const context = { currentTime: 0 }
    const transport = createTransport(context, { bpm: 120 })
    const bars: { bar: number; time: number }[] = []
    const downbeats: number[] = []
    transport.onBar(({ bar, time }) => { bars.push({ bar, time }) })
    createStepSequencer(transport, { pattern: Array.from({ length: 16 }, () => 1) }, (_v, step, pos) => {
      if (step === 0) downbeats.push(pos.time)
    })

    transport.play()
    context.currentTime = TICK * 33
    await new Promise(resolve => setTimeout(resolve, 60))
    transport.stop()

    expect(bars.map(({ bar }) => bar)).toEqual([0, 1, 2])
    bars.forEach(({ time }, i) => { expect(time).toBeCloseTo(downbeats[i] ?? NaN, 6) })
  })
})

describe('starting partway through a song', () => {
  const collect = async (startBar: number, untilBar: number) => {
    const context = { currentTime: 0 }
    const transport = createTransport(context, { bpm: 120 })
    const events: string[] = []
    const add = (name: string, props: Omit<Parameters<typeof createStepSequencer>[1], 'pattern'>, length: number) => {
      createStepSequencer(
        transport,
        { pattern: Array.from({ length }, (_, i) => i + 1), ...props },
        (value, step, { bar }) => { events.push(`${name}:${String(bar)}:${String(step)}:${String(value)}`) },
      )
    }
    add('odd length', {}, 12)
    add('every', { every: { n: 2, transform: pattern => [...pattern.slice(1), ...pattern.slice(0, 1)] } }, 16)
    add('chance', { stepProb: [0.5], seed: 7 }, 16)
    add('degrade', { degrade: 0.5, seed: 7 }, 16)
    add('stretch', { stretch: 3 }, 16)

    transport.seek(startBar)
    transport.play()
    context.currentTime = TICK * 16 * (untilBar - startBar) - 0.1 - TICK / 2
    await new Promise(resolve => setTimeout(resolve, 60))
    transport.stop()
    return events
  }

  it('plays the same steps as playing from the top', async () => {
    const fromTop = await collect(0, 8)
    const fromBarFive = await collect(5, 8)
    expect(fromBarFive.length).toBeGreaterThan(0)
    expect(fromBarFive).toEqual(fromTop.filter(event => Number(event.split(':')[1]) >= 5))
  })
})

describe('a stretched pattern that is a function', () => {
  it('gets the bar of the pattern, not of the song', async () => {
    const context = { currentTime: 0 }
    const transport = createTransport(context, { bpm: 120 })
    const asked: string[] = []
    createStepSequencer(transport, { pattern: (step, bar) => { asked.push(`${String(bar)}:${String(step)}`); return 0 }, stretch: 2 }, () => undefined)
    transport.play()
    context.currentTime = TICK * 40
    await new Promise(resolve => setTimeout(resolve, 60))
    transport.stop()
    expect(asked.slice(14, 18)).toEqual(['0:14', '0:15', '1:0', '1:1'])
  })
})

describe('stopping on a bar', () => {
  it('does not play the first step of that bar', async () => {
    const context = { currentTime: 0 }
    const transport = createTransport(context, { bpm: 120 })
    const steps: number[] = []
    transport.onBar(({ bar }) => { if (bar === 1) transport.stop() })
    createStepSequencer(transport, { pattern: [1] }, (_v, _step, { time }) => { steps.push(time) })
    transport.play()
    context.currentTime = TICK * 40
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(steps).toHaveLength(16)
  })
})
