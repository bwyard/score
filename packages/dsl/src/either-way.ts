// Instruments that take their settings as one object, or by position with commands after them.

import type { ChainablePart } from './chain.js'
import type { InstrumentDescriptor } from './types.js'
import * as described from './instruments.js'
import * as chained from './melodic.js'

type EitherWay<Settings extends object, Args extends ReadonlyArray<unknown>> = {
  (settings: Settings): InstrumentDescriptor
  (...args: Args): ChainablePart
}

const isSettings = (value: unknown): boolean => typeof value === 'object' && value !== null && !Array.isArray(value)

const eitherWay = <Settings extends object, Args extends ReadonlyArray<unknown>>(
  describe: (settings: Settings) => InstrumentDescriptor,
  chain: (...args: Args) => ChainablePart,
): EitherWay<Settings, Args> =>
  ((...args: Args) => isSettings(args[0]) ? describe(args[0] as Settings) : chain(...args)) as EitherWay<Settings, Args>

/**
 * A plain synth. Write its wave and pitch and put commands after it, or give all settings as one object.
 *
 * @example
 * ```ts
 * Synth('sine', 'C3').notes(['C3', 'E3', 'G3']).volume(0.5)
 * Synth({ wave: 'sine' })
 * ```
 */
export const Synth = eitherWay(described.Synth, chained.Synth)

/**
 * A sound file. Write its path and put commands after it, or give all settings as one object.
 *
 * @example
 * ```ts
 * Sample('./clap.wav').hits(4, 12)
 * Sample({ path: './clap.wav', loop: true })
 * ```
 */
export const Sample = eitherWay(described.Sample, chained.Sample)

/**
 * A theremin. Write its pitch and put commands after it, or give all settings as one object.
 *
 * @example
 * ```ts
 * Theremin('A4').volume(0.4)
 * Theremin({ note: 'A4' })
 * ```
 */
export const Theremin = eitherWay(described.Theremin, chained.Theremin)

/**
 * A saxophone. Write its pitch and put commands after it, or give all settings as one object.
 *
 * @example
 * ```ts
 * Sax('A4').notes(['A4', 'B4']).dur(0.35)
 * Sax({ gain: 0.3 })
 * ```
 */
export const Sax = eitherWay(described.Sax, chained.Sax)

/**
 * An arpeggio. Write its notes and put commands after it, or give all settings as one object.
 *
 * @example
 * ```ts
 * Arp(['C4', 'E4', 'G4']).delay(0.375, 0.3)
 * Arp({ notes: ['C4', 'E4'], mode: 'pingpong' })
 * ```
 */
export const Arp = eitherWay(described.Arp, chained.Arp)
