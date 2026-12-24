// pluck.ts — Karplus-Strong string pluck component for @score/components
//
// A short burst of noise goes round a loop that is one period long, and loses some of its highs each time.
// Worked out sample by sample, because audio nodes cannot feed back faster than every 128 samples: such a
// loop is out of tune above 370 Hz.

import type { AudioComponent, BackendBuffer, BackendBufferSourceNode, ScoreAudioContext, ScoreAudioNode } from '@score/core'
import { prngNext, uid } from '@score/core'

/**
 * Configuration props for {@link createPluck}.
 */
export type PluckProps = {
  /** Fundamental frequency in Hz. Default `220`. */
  readonly frequency?: number
  /**
   * Feedback gain (string "damping" inverse). Range 0–1.
   * Higher values sustain longer; ≥1 would be unstable. Default `0.99`.
   */
  readonly feedback?: number
  /**
   * Noise burst duration in seconds. Short burst gives a crisp attack.
   * Default `0.02` (20 ms).
   */
  readonly burstDuration?: number
  /** Output gain 0–1. Default `0.7`. */
  readonly gain?: number
}

/**
 * A Karplus-Strong string pluck component.
 * Extends {@link AudioComponent} with note-on / note-off.
 */
export type PluckComponent = AudioComponent & {
  /**
   * Pluck the string.
   * The string rings and decays naturally; no explicit noteOff is needed.
   * @param time - Schedule time in seconds. Defaults to `context.currentTime`.
   */
  readonly noteOn: (time?: number) => void
  /**
   * No-op for API compatibility — pluck decays naturally.
   * @param time - Ignored.
   */
  readonly noteOff: (time?: number) => void
  /**
   * Set the pitch in Hz, also of a string that still sounds.
   * @param value - Target frequency in Hz.
   * @param time  - Optional schedule time.
   */
  readonly setFrequency: (value: number, time?: number) => void
  /**
   * Set the output gain.
   * @param value - Gain 0–1.
   * @param time  - Optional schedule time.
   */
  readonly setGain: (value: number, time?: number) => void
}

const LOWEST_HZ = 20
const HIGHEST_HZ = 8000
const LONGEST_SECONDS = 5
const QUIET = 0.001
const NOISE_SEED = 1983

type StringShape = { readonly frequency: number; readonly feedback: number; readonly burstDuration: number }

const within = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value))

const secondsUntilQuiet = ({ frequency, feedback }: StringShape): number =>
  Math.min(LONGEST_SECONDS, (feedback <= 0 ? 1 : 1 + Math.log(QUIET) / Math.log(feedback)) / frequency + 0.05)

/**
 * The sound of a plucked string, with its loudest sample at 1. The same string always gives the same sound.
 *
 * @param shape - Pitch in Hz, how much of the sound is left after each round, and seconds of noise at the start.
 * @param sampleRate - Samples per second.
 * @returns The samples.
 *
 * @example
 * ```ts
 * const lowE = pluckedString({ frequency: 82.4, feedback: 0.99, burstDuration: 0.02 }, 48000)
 * ```
 */
export const pluckedString = (shape: StringShape, sampleRate: number): Float32Array => {
  const samples = new Float32Array(Math.ceil((shape.burstDuration + secondsUntilQuiet(shape)) * sampleRate))
  const burst = Math.max(1, Math.round(shape.burstDuration * sampleRate))
  // The mean of two neighbours is half a sample late.
  const period = sampleRate / shape.frequency - 0.5
  const [whole, part] = [Math.floor(period), period % 1]
  const ago = (now: number, by: number): number => samples[now - by] ?? 0
  const state = { seed: NOISE_SEED, loudest: 0 }
  samples.forEach((_, now) => {
    const between = (by: number): number => ago(now, by) * (1 - part) + ago(now, by + 1) * part
    const [roll, seed] = prngNext(state.seed)
    const noise = now < burst ? (roll * 2 - 1) * (1 - now / burst) : 0
    const sample = noise + shape.feedback * (between(whole) + between(whole + 1)) / 2
    samples[now] = sample
    state.seed = seed
    state.loudest = Math.max(state.loudest, Math.abs(sample))
  })
  const fade = Math.min(samples.length, Math.round(0.01 * sampleRate))
  return samples.map((x, now) => x / state.loudest * Math.min(1, (samples.length - now) / fade))
}

const MOST_STRINGS = 64

// HARDWARE BOUNDARY — strings that were plucked before. Working one out can take longer than a tick.
const known = new WeakMap<ScoreAudioContext, Map<string, BackendBuffer>>()

const stringOn = (context: ScoreAudioContext, shape: StringShape): BackendBuffer => {
  const strings = known.get(context) ?? new Map<string, BackendBuffer>()
  known.set(context, strings)
  const key = [shape.frequency, shape.feedback, shape.burstDuration].join(' ')
  const buffer = strings.get(key) ?? context.createBuffer(pluckedString(shape, context.sampleRate))
  const [oldest] = strings.keys()
  if (oldest !== undefined && !strings.has(key) && strings.size >= MOST_STRINGS) strings.delete(oldest)
  strings.set(key, buffer)
  return buffer
}

// HARDWARE BOUNDARY — the string that sounds now, and the pitch of the next one.
type StringState = { source: BackendBufferSourceNode | undefined; playing: number; frequency: number }

/**
 * Create a Karplus-Strong string pluck component.
 *
 * The string rings by itself until it is quiet, high notes for less long than low ones.
 *
 * @param context - Backend audio context.
 * @param props   - Pluck configuration. All fields optional.
 * @returns A {@link PluckComponent} with `id` prefixed `pluck` and `type` set to `'pluck'`.
 *
 * @example
 * ```ts
 * // Guitar-like pluck at E2
 * const pluck = createPluck(context, { frequency: 82.4, feedback: 0.995 })
 * pluck.connect(context.destination)
 * pluck.noteOn(context.currentTime)
 * ```
 *
 * @see {@link pluckedString} — the sound itself
 * @see {@link PluckProps}
 * @see {@link PluckComponent}
 * @throws Never — invalid props are silently clamped.
 */
export const createPluck = (
  context: ScoreAudioContext,
  props?: PluckProps,
): PluckComponent => {
  const feedback      = within(props?.feedback ?? 0.99, 0, 0.9999)
  const burstDuration = within(props?.burstDuration ?? 0.02, 0.001, 0.5)
  const outputGain    = context.createGain({ gain: props?.gain ?? 0.7 })
  const audible       = (hz: number): number => within(hz, LOWEST_HZ, HIGHEST_HZ)
  const state: StringState = { source: undefined, playing: 0, frequency: audible(props?.frequency ?? 220) }

  const silence = (time?: number): void => {
    try { state.source?.stop(time) } catch { /* already stopped */ }
  }

  const component: PluckComponent = {
    id:   uid('pluck'),
    type: 'pluck' as const,

    noteOn: (time?: number) => {
      const at = time ?? context.currentTime
      silence(at)
      const { frequency } = state
      const source = context.createBufferSource(stringOn(context, { frequency, feedback, burstDuration }))
      source.connect(outputGain)
      source.start(at)
      source.onended = () => { try { source.disconnect() } catch { /* already disconnected */ } }
      state.source = source
      state.playing = frequency
    },

    noteOff: (_time?: number) => { /* natural decay */ },

    setFrequency: (value: number, time?: number) => {
      state.frequency = audible(value)
      if (state.playing > 0) state.source?.setPlaybackRate(state.frequency / state.playing, time)
    },

    setGain: (value: number, time?: number) => {
      outputGain.setGain(value, time)
    },

    connect: (destination: ScoreAudioNode) => {
      outputGain.connect(destination)
      return component
    },

    disconnect: () => {
      try { outputGain.disconnect() } catch { /* already disconnected */ }
      return component
    },

    dispose: () => {
      silence()
      try { outputGain.disconnect() } catch { /* already disconnected */ }
    },
  }

  return component
}
