// ScoreEngine — hydrates a SongDefinition into real audio.
//
// Each track gets its own mixer channel. Effects descriptors are hydrated
// into AudioComponents via EFFECTS_REGISTRY and passed to the channel.
// Instrument descriptors are dispatched via INSTRUMENT_REGISTRY lookup
// (replacing the previous 14-case instrument switch — see refactor-audit.md).
//
// Dispatch models (per INSTRUMENT_REGISTRY comment in @score/instruments):
//   A — Percussion   (create-once, trigger per hit):   kick, snare, hihat, kick808 …
//   B — Generic Synth (persistent, triggerNote):        synth
//   B' — Melodic Voice (create per step):               subsynth, fmsynth, pad, rhodes, pluck, bass-303
//   C — Continuous   (boot once, setFrequency per step): theremin, sax
//   D — State machine:                                  arp
//   E — Special      (pre-decoded buffer):              sample

import { readFileSync } from 'node:fs'
import {
  webAudioBackend,
  decodeSample,
  createSamplePlayer,
  createScoreError,
} from '@score/core'
import type {
  EffectDescriptor,
  AudioComponent,
  ScoreAudioContext,
  BackendAnalyserNode,
} from '@score/core'
import {
  Theremin as createTheremin,
  Sax as createSax,
  prerenderPercussion,
  type PercussionComponent,
} from '@score/components'
import {
  INSTRUMENT_REGISTRY,
  EFFECTS_REGISTRY,
  PERCUSSION_INSTRUMENT_TYPES,
  MELODIC_VOICE_INSTRUMENT_TYPES,
  MELODIC_INSTRUMENT_TYPE_SET,
  DEFAULT_KICK_PATTERN,
  type InstrumentType,
  type EffectType,
  type GenericSynthComponent,
} from '@score/instruments'
import { createMixer } from '@score/mixer'
import type { EQProps } from '@score/effects'
import { createTransport, createStepSequencer } from '@score/sequencer'
import type { PatternInput, Position } from '@score/sequencer'
import { resolveFreq } from '@score/dsl'
import { ARPEGGIOS } from './arpeggio.js'
import { effectsOf, secondsOf } from './effect-settings.js'
import { everyOf, notesOf, oneByOne, rhythmOf, withNotes } from './patterns.js'
import { frequencyInScale } from './pitch.js'
import { fadeLevel, isInRange, muteEnvelope } from './gating.js'
import type {
  SongDefinition, InstrumentDescriptor, PartDescriptor,
  KickProps, SnareProps, HiHatProps, SynthDSLProps, SampleProps,
  ThereminDSLProps, SaxDSLProps, ArpDSLProps, TrackProps,
} from '@score/dsl'

type Context    = ReturnType<typeof webAudioBackend.createContext>
type GainNode   = ReturnType<Context['createGain']>
type CommonProps = Record<string, unknown>

// ── Melodic voice shape (shared by Model B' instruments) ──────────────────────
// All of: subsynth, fmsynth, pad, rhodes, pluck, bass-303 implement this.

type MelodicVoiceComponent = AudioComponent & {
  readonly noteOn:   (time?: number) => void
  readonly noteOff?: (time?: number) => void
}

// ── Effect hydration ──────────────────────────────────────────────────────────
// EFFECTS_REGISTRY replaces the 15-case hydrateEffect switch.
// Unknown types fall through to an EQ pass-through with an error log.

const hydrateEffect = (ctx: ScoreAudioContext, desc: EffectDescriptor): AudioComponent => {
  // Check via 'in' so TypeScript does not narrow out the undefined case
  if (!(desc.effectType in EFFECTS_REGISTRY)) {
    console.error(`[score-engine] unknown effect type: '${desc.effectType}' — skipped`)
    return (EFFECTS_REGISTRY['eq'] as unknown as (ctx: ScoreAudioContext) => AudioComponent)(ctx)
  }
  const factory = EFFECTS_REGISTRY[desc.effectType as EffectType]
  return (factory as unknown as (ctx: ScoreAudioContext, p: unknown) => AudioComponent)(ctx, desc.props)
}

/** Note lengths such as `'8n'` in seconds. */
const atTempo = (desc: EffectDescriptor, bpm: number): EffectDescriptor => {
  const { time } = desc.props as { readonly time?: unknown }
  if (typeof time !== 'string') return desc
  const seconds = secondsOf(time, bpm)
  if (seconds === undefined) {
    throw createScoreError(`'${time}' is no note length. Use seconds, or a note length such as '8n', '8t' or '8n.'.`)
  }
  return { ...desc, props: { ...desc.props, time: seconds } }
}

type BuiltEffect = { readonly component: AudioComponent; readonly written: EffectDescriptor }

/** Give an echo whose time is a note length the length that note has now. */
const followTempo = (bpm: number) => ({ component, written }: BuiltEffect): void => {
  const { time } = atTempo(written, bpm).props as { readonly time?: number }
  if (time !== undefined && time !== (written.props as { readonly time?: unknown }).time) {
    (component as { readonly setTime?: (seconds: number) => void }).setTime?.(time)
  }
}

const buildEffectsChain = (
  ctx: ScoreAudioContext,
  descriptors: ReadonlyArray<EffectDescriptor> | undefined,
  bpm: number,
): ReadonlyArray<BuiltEffect> => {
  if (!descriptors || descriptors.length === 0) return []
  return descriptors.flatMap(d => {
    try {
      return [{ component: hydrateEffect(ctx, atTempo(d, bpm)), written: d }]
    } catch (err) {
      // Effect hydration failure — log and skip. One bad effect must not crash
      // the whole song boot. The channel will have a gap in its effects chain
      // but audio continues uninterrupted.
      console.error(`[score-engine] effect '${d.effectType}' failed to hydrate — skipped`, err)
      return []
    }
  })
}

// ── Type guards ───────────────────────────────────────────────────────────────

export { muteEnvelope }

export const isInstrumentDescriptor = (comp: unknown): comp is InstrumentDescriptor => {
  if (typeof comp !== 'object' || comp === null) return false
  return (comp as { _type?: unknown })._type === 'InstrumentDescriptor'
}

export const isPartDescriptor = (comp: unknown): comp is PartDescriptor => {
  if (typeof comp !== 'object' || comp === null) return false
  return (comp as { _type?: unknown })._type === 'ChainablePart'
}

// ── Instrument classification ─────────────────────────────────────────────────
// Derived automatically from INSTRUMENT_REGISTRY — no manual maintenance needed.
// When adding a new instrument: add its entry to @score/instruments/src/index.ts.
// These sets update on their own.

// Aliases for local readability — same objects exported by @score/instruments.
const PERCUSSION_REGISTRY_TYPES = PERCUSSION_INSTRUMENT_TYPES
const MELODIC_VOICE_TYPES        = MELODIC_VOICE_INSTRUMENT_TYPES
const PERCUSSION_TYPES           = PERCUSSION_INSTRUMENT_TYPES
const AMP_ADSR_TYPES: ReadonlySet<InstrumentType> = new Set(['fmsynth', 'rhodes', 'bass-303'])

// ── Pitch helpers ─────────────────────────────────────────────────────────────

// Apply pitch/octave/scale transforms to a base frequency.
const applyPitchTransforms = (
  freq: number,
  props: { pitchOffset?: number; octave?: number; scale?: { name: string; root: string } },
): number => {
  const semitones = (props.pitchOffset ?? 0) + (props.octave ?? 0) * 12
  const shifted = semitones !== 0 ? freq * Math.pow(2, semitones / 12) : freq
  return props.scale ? frequencyInScale(shifted, props.scale) : shifted
}

// ── Normalize helpers — split from partToInstrumentDescriptor ─────────────────

/**
 * Map chain-API `_volume` to `gain` (melodic instruments) or `volume` (percussion).
 * Percussion factories convert `volume` → `gain` internally at dispatch time.
 */
const normalizeVolumeField = (
  instrumentType: string,
  volume: number | undefined,
): { readonly gain: number } | { readonly volume: number } | Record<never, never> => {
  if (volume === undefined) return {}
  return MELODIC_INSTRUMENT_TYPE_SET.has(instrumentType) ? { gain: volume } : { volume }
}

// Drums have no pitch, and an arp steps through its notes by itself.
const hasPitchedSteps = (instrumentType: string): boolean =>
  instrumentType !== 'arp' && instrumentType !== 'sample' && MELODIC_INSTRUMENT_TYPE_SET.has(instrumentType)

/** Voices name their amplitude envelope differently. */
const normalizeEnvelope = (part: PartDescriptor): CommonProps => {
  const adsr = part._adsr
  if (adsr === undefined) return {}
  const type = part.instrumentType as InstrumentType
  if (PERCUSSION_TYPES.has(type) || type === 'supersaw') return { envelope: adsr, ...adsr }
  const key = AMP_ADSR_TYPES.has(type) ? 'ampAdsr' : 'adsr'
  return { envelope: adsr, [key]: adsr }
}

const playedBy = (part: PartDescriptor, rhythm: PatternInput | undefined, notesIn: ReturnType<typeof notesOf>): PatternInput<number | string> | undefined => {
  const { _notes: notes = [], _mapNotesFn: mapNotes, instrumentType } = part
  if (notes.length === 0 || !hasPitchedSteps(instrumentType)) return rhythm
  if (rhythm !== undefined) return withNotes(rhythm, notesIn, mapNotes === undefined)
  return mapNotes !== undefined && MELODIC_VOICE_TYPES.has(instrumentType as InstrumentType) ? oneByOne(notesIn) : undefined
}

/**
 * Convert a chain-API {@link PartDescriptor} to an {@link InstrumentDescriptor} the engine can hydrate.
 *
 * @param part    - The chain-API part descriptor to hydrate.
 * @param songCtx - Song context (bpm, seed, bars, timeSignature) threaded from createScoreEngine.
 */
export const partToInstrumentDescriptor = (
  part: PartDescriptor,
  songCtx?: { bpm?: number; seed?: number },
): InstrumentDescriptor => {
  const settings = { bpm: songCtx?.bpm ?? 120, seed: part._seed ?? songCtx?.seed ?? 0 }
  const rhythm   = rhythmOf(part, settings)
  const notesIn  = notesOf(part, settings)
  const notes    = part._notes === undefined ? undefined : notesIn(0)
  const playedPattern = playedBy(part, rhythm, notesIn)
  const every = everyOf(part, playedPattern, settings)
  const effects = effectsOf(part)

  return {
    _type:          'InstrumentDescriptor',
    instrumentType: part.instrumentType as InstrumentDescriptor['instrumentType'],
    id:             part.id,
    type:           part.type,
    connect:        part.connect,
    disconnect:     part.disconnect,
    dispose:        part.dispose,
    ...(part._fromBar     !== undefined ? { _fromBar:     part._fromBar     } : {}),
    ...(part._untilBar    !== undefined ? { _untilBar:    part._untilBar    } : {}),
    ...(part._fadeInBars  !== undefined ? { _fadeInBars:  part._fadeInBars  } : {}),
    ...(part._fadeOutBars !== undefined ? { _fadeOutBars: part._fadeOutBars } : {}),
    ...(part._chokeGroup  !== undefined ? { _chokeGroup:  part._chokeGroup  } : {}),
    ...(part._mute        !== undefined ? { _mute:        part._mute        } : {}),
    ...(part._solo        !== undefined ? { _solo:        part._solo        } : {}),
    props: {
      ...normalizeVolumeField(part.instrumentType, part._volume),
      ...(playedPattern   !== undefined ? { pattern:  playedPattern   } : {}),
      ...normalizeEnvelope(part),
      ...(effects         !== undefined ? { effects                   } : {}),
      ...(part._eq        !== undefined ? { eq: { low: part._eq.lo, mid: part._eq.mid, high: part._eq.hi } } : {}),
      ...(part._swing     !== undefined ? { swing:    part._swing     } : {}),
      ...(part._humanize  !== undefined ? { humanize: part._humanize  } : {}),
      ...(part._degrade   !== undefined ? { degrade:  part._degrade   } : {}),
      ...(part._pan       !== undefined ? { pan:      part._pan       } : {}),
      ...(part._model        !== undefined ? { model:       part._model        } : {}),
      ...(part._pitchOffset  !== undefined ? { pitchOffset: part._pitchOffset  } : {}),
      ...(part._octave       !== undefined ? { octave:      part._octave       } : {}),
      ...(part._scale        !== undefined ? { scale:       part._scale        } : {}),
      ...(part._glide        !== undefined ? { glide:       part._glide        } : {}),
      ...(part._dur          !== undefined ? { dur:         part._dur          } : {}),
      ...(part._seed         !== undefined ? { seed:        part._seed         } : {}),
      // Fix: map _filter chain method → props.filter (SubSynth, Synth, Pad, etc.)
      ...(part._filter !== undefined ? { filter: part._filter } : {}),
      // Fix: bass-303 engine reads props.cutoff/resonance not props.filter — also map for it
      ...(part._filter !== undefined && part.instrumentType === 'bass-303'
        ? { cutoff: part._filter.frequency, resonance: part._filter.Q ?? 1 }
        : {}),
      // Runtime sequencer extras — mask/stepProb gate steps; every transforms per cycle; stretch slows rate
      ...(part._mask     !== undefined ? { mask:     part._mask     } : {}),
      ...(part._stepProb !== undefined ? { stepProb: part._stepProb } : {}),
      ...(every          !== undefined ? { every                    } : {}),
      ...(part._stretch  !== undefined ? { stretch:  part._stretch  } : {}),
      ...(part._stutter  !== undefined ? { stutter:  part._stutter  } : {}),
      // Map _tone chain field → props.tone (Snare, Snare909 bandpass frequency)
      ...(part._tone     !== undefined ? { tone:     part._tone     } : {}),
      ...part.props,
      // An arpeggio is made with notes, and may be given others later.
      ...(notes            !== undefined ? { notes   } : {}),
      ...(part._mapNotesFn !== undefined ? { notesIn } : {}),
    },
  }
}

/** What a song can ask for and this engine cannot play. */
const UNHEARD = {
  _sends:       '.send()',
  _sidechain:   '.duckWith(), .pumpWith(), .swellWith() and .sidechain()',
  _layers:      '.layer()',
  _modulations: '.tremolo(), .vibrato(), .wobble(), .autopan() and other modulation',
} as const

const warnUnheard = (song: SongDefinition): void => {
  const parts: ReadonlyArray<unknown> = song.tracks.map(track => track._type === 'TrackComponent' ? track.component : track)
  const asked = Object.entries(UNHEARD)
    .filter(([field]) => parts.some(part => isPartDescriptor(part) && part[field as keyof typeof UNHEARD] !== undefined))
    .map(([, words]) => words)
  if (asked.length > 0) console.warn(`[score-engine] not heard yet: ${asked.join('; ')}`)
}

// ── Tracks ────────────────────────────────────────────────────────────────────

/** An instrument with the mix settings that `Track()` gave it. */
type MixedDescriptor = InstrumentDescriptor & { readonly trackVolume: number }

const withPan = (props: InstrumentDescriptor['props'], pan: number): InstrumentDescriptor['props'] =>
  Object.assign({}, props, { pan })

const resolveTrack = (track: SongDefinition['tracks'][number], songCtx: { bpm: number; seed: number }): ReadonlyArray<MixedDescriptor> => {
  const [component, settings]: readonly [unknown, TrackProps] =
    track._type === 'TrackComponent' ? [track.component, track] : [track, {}]
  const descriptor = isPartDescriptor(component) ? partToInstrumentDescriptor(component, songCtx) : component
  if (!isInstrumentDescriptor(descriptor)) return []
  return [{
    ...descriptor,
    trackVolume: settings.volume ?? 1,
    ...(settings.mute !== undefined ? { _mute: settings.mute } : {}),
    ...(settings.solo !== undefined ? { _solo: settings.solo } : {}),
    ...(settings.pan  !== undefined ? { props: withPan(descriptor.props, settings.pan) } : {}),
  }]
}

const resolveTracks = (song: SongDefinition): ReadonlyArray<MixedDescriptor> =>
  song.tracks.flatMap(track => resolveTrack(track, { bpm: song.bpm, seed: song.seed }))

// ── Sequencer timing helper ───────────────────────────────────────────────────

// Extracts swing/humanize/degrade from a hydrated instrument props object
// and returns only the fields accepted by StepSequencerProps.
const seqExtras = (
  props: CommonProps,
  seed?: number,
): { swing?: number; humanize?: number; degrade?: number; seed?: number } => ({
  ...(typeof props.swing    === 'number' ? { swing:    props.swing    } : {}),
  ...(typeof props.humanize === 'number' ? { humanize: props.humanize } : {}),
  ...(typeof props.degrade  === 'number' ? { degrade:  props.degrade  } : {}),
  ...(seed !== undefined ? { seed } : {}),
})

// ── Default patterns ──────────────────────────────────────────────────────────
// Percussion defaults live in INSTRUMENT_REGISTRY entries (defaultPattern field).
// DEFAULT_KICK_PATTERN is imported above as the fallback for unknown percussion types.
// DEFAULT_SYNTH_PATTERN is local — only the synth/melodic dispatchers use it.

const DEFAULT_SYNTH_PATTERN = [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0]

// Per-type default patterns come from INSTRUMENT_REGISTRY entries (.defaultPattern).
// DEFAULT_KICK_PATTERN stays here as the fallback for unknown percussion types.

// ── seqPatternExtras — thread pattern-transform props into createStepSequencer ─
// Reads mask/stepProb/every/stretch from comp.props and returns the subset that
// is non-undefined, ready to spread into StepSequencerProps.

type EveryTransform = { readonly n: number; readonly transform: (p: number[]) => number[] }

const seqPatternExtras = (props: CommonProps) => ({
  ...(props['mask']     !== undefined ? { mask:     props['mask']     as PatternInput } : {}),
  ...(props['stepProb'] !== undefined ? { stepProb: props['stepProb'] as ReadonlyArray<number> } : {}),
  ...(props['every']    !== undefined ? { every:    props['every']    as EveryTransform } : {}),
  ...(props['stretch']  !== undefined ? { stretch:  props['stretch']  as number } : {}),
  ...(props['stutter']  !== undefined ? { stutter:  props['stutter']  as number } : {}),
})

// ── computeNoteDur — note duration for Model B' melodic voice instruments ──────
// Returns undefined for pluck (Karplus-Strong — natural decay, no noteOff).

const computeNoteDur = (instrumentType: InstrumentType, props: CommonProps): number | undefined => {
  if (instrumentType === 'pluck') return undefined

  const dur = props.dur as number | undefined
  if (dur !== undefined) return dur

  // bass-303 and FM-family use ampAdsr; subtractive-family uses adsr
  const adsrKey = AMP_ADSR_TYPES.has(instrumentType) ? 'ampAdsr' : 'adsr'
  const adsr = (props[adsrKey] as { attack?: number; decay?: number; release?: number } | undefined) ?? {}

  const defaultsByType: Record<string, { attack: number; decay: number; release: number }> = {
    pad:      { attack: 0.3,   decay: 0.2, release: 1.2 },
    rhodes:   { attack: 0.005, decay: 0.9, release: 0.5 },
    'bass-303': { attack: 0.003, decay: 0.2, release: 0.1 },
  }
  const defaults = defaultsByType[instrumentType] ?? { attack: 0.01, decay: 0.1, release: 0.3 }

  const attack  = adsr.attack  ?? defaults.attack
  const decay   = adsr.decay   ?? defaults.decay
  const release = adsr.release ?? defaults.release
  return attack + decay + release + 0.02
}

// ── Instrument trigger functions ──────────────────────────────────────────────
// Kept as exports for use by the offline renderer (renderer.ts).
// The live engine now dispatches via INSTRUMENT_REGISTRY (see dispatch functions below).

export const triggerKick = (ctx: Context, time: number, props: KickProps, dest: GainNode): void => {
  const freq = props.synth?.frequency ?? 80
  const drop = props.synth?.pitchDrop ?? 0.1
  const gain = props.volume ?? 0.85
  const dur  = drop + 0.15
  const osc  = ctx.createOscillator({ type: 'sine', frequency: freq })
  const vol  = ctx.createGain({ gain: 0 })
  osc.connect(vol)
  vol.connect(dest)
  // 3 ms attack ramp prevents hard-onset click; decay follows the pitch drop
  vol.scheduleEnvelope({ peak: gain, attack: 0.003, decay: dur - 0.003, sustain: 0, release: 0, startTime: time, duration: dur })
  osc.start(time)
  osc.setFrequency(30, time + drop)
  osc.stop(time + dur)
  osc.onended = () => {
    try { osc.disconnect() } catch { /* ok */ }
    try { vol.disconnect() } catch { /* ok */ }
  }
}

export const triggerSnare = (ctx: Context, time: number, props: SnareProps, dest: GainNode): void => {
  const gain  = props.volume ?? 0.5
  const decay = props.decay  ?? 0.12
  const tone  = props.tone   ?? 5000

  // Body — short sine transient (the crack/attack)
  const body  = ctx.createOscillator({ type: 'sine', frequency: 185 })
  const bGain = ctx.createGain({ gain: 0 })
  body.connect(bGain)
  bGain.connect(dest)
  bGain.scheduleEnvelope({ peak: gain * 0.7, attack: 0.002, decay: 0.06, sustain: 0, release: 0, startTime: time, duration: 0.09 })
  body.start(time)
  body.setFrequency(100, time + 0.05)
  body.stop(time + 0.09)
  body.onended = () => {
    try { body.disconnect()  } catch { /* ok */ }
    try { bGain.disconnect() } catch { /* ok */ }
  }

  // Noise — filtered burst (the snare wire rattle)
  const noise  = ctx.createNoise({ type: 'white' })
  const filter = ctx.createFilter({ type: 'bandpass', frequency: tone, Q: 0.8 })
  const nGain  = ctx.createGain({ gain: 0 })
  noise.connect(filter)
  filter.connect(nGain)
  nGain.connect(dest)
  nGain.scheduleEnvelope({ peak: gain * 0.5, attack: 0.001, decay, sustain: 0, release: 0, startTime: time, duration: decay + 0.02 })
  noise.start(time)
  noise.stop(time + decay + 0.02)
  noise.onended = () => {
    try { noise.disconnect()  } catch { /* ok */ }
    try { filter.disconnect() } catch { /* ok */ }
    try { nGain.disconnect()  } catch { /* ok */ }
  }
}

// Bandpass bands matching createGenericHihat in @score/instruments.
// Three resonant peaks + ±2% per-hit detune for machine-gun prevention.
const HIHAT_BANDS = [
  { frequency: 3500, Q: 1.5 },
  { frequency: 6000, Q: 2.0 },
  { frequency: 10000, Q: 1.5 },
] as const
const HIHAT_HPF       = 4000
const HIHAT_DETUNE    = 0.02

export const triggerHiHat = (ctx: Context, time: number, props: HiHatProps, dest: GainNode): void => {
  const gain = props.volume ?? 0.25
  const dur  = props.open   ? 0.3 : 0.06

  const noise   = ctx.createNoise({ type: 'white' })
  const sumGain = ctx.createGain({ gain: 1 / HIHAT_BANDS.length })

  const bands = HIHAT_BANDS.map(({ frequency, Q }) => {
    const detunedFreq = frequency * (1 + (Math.random() * HIHAT_DETUNE * 2 - HIHAT_DETUNE))
    const bp = ctx.createFilter({ type: 'bandpass', frequency: detunedFreq, Q })
    noise.connect(bp)
    bp.connect(sumGain)
    return bp
  })

  const hpf = ctx.createFilter({ type: 'highpass', frequency: HIHAT_HPF })
  const vol = ctx.createGain({ gain: 0 })

  sumGain.connect(hpf)
  hpf.connect(vol)
  vol.connect(dest)

  vol.scheduleEnvelope({ peak: gain, attack: 0.001, decay: dur - 0.001, sustain: 0, release: 0, startTime: time, duration: dur })
  noise.start(time)
  noise.stop(time + dur)
  noise.onended = () => {
    try { noise.disconnect()   } catch { /* ok */ }
    for (const bp of bands)  { try { bp.disconnect()     } catch { /* ok */ } }
    try { sumGain.disconnect() } catch { /* ok */ }
    try { hpf.disconnect()     } catch { /* ok */ }
    try { vol.disconnect()     } catch { /* ok */ }
  }
}

export const triggerSynth = (
  ctx: Context,
  time: number,
  props: SynthDSLProps,
  freq: number,
  dest: GainNode,
): void => {
  const env     = props.envelope ?? {}
  const attack  = env.attack  ?? 0.005
  const decay   = env.decay   ?? 0.08
  const sustain = env.sustain ?? 0.7
  const release = env.release ?? 0.05
  const peak    = props.gain  ?? 0.25
  const noteDur = attack + decay + release + 0.02

  const osc  = ctx.createOscillator({ type: props.wave ?? 'sawtooth', frequency: freq })
  const gain = ctx.createGain({ gain: 0 })

  if (props.filter) {
    const filt = ctx.createFilter({
      type: props.filter.type ?? 'lowpass',
      frequency: props.filter.frequency ?? 2000,
      ...(props.filter.Q !== undefined && { Q: props.filter.Q }),
    })
    osc.connect(filt)
    filt.connect(gain)
    osc.onended = () => {
      try { osc.disconnect()  } catch { /* ok */ }
      try { filt.disconnect() } catch { /* ok */ }
      try { gain.disconnect() } catch { /* ok */ }
    }
  } else {
    osc.connect(gain)
    osc.onended = () => {
      try { osc.disconnect()  } catch { /* ok */ }
      try { gain.disconnect() } catch { /* ok */ }
    }
  }
  gain.connect(dest)
  gain.scheduleEnvelope({ peak, attack, decay, sustain, release, startTime: time, duration: noteDur })
  osc.start(time)
  osc.stop(time + noteDur)
}

// ── Patch props ───────────────────────────────────────────────────────────────

/** Surgical parameter updates applied to a running {@link ScoreEngine}. */
export type PatchProps = {
  /** New BPM. Applied immediately via the transport clock. */
  readonly bpm?: number
  /** New master volume in `[0, 1]`. Applied to the mixer master gain. */
  readonly masterVolume?: number
  /** Per-track updates. Each entry targets a track by its zero-based index. */
  readonly tracks?: ReadonlyArray<{
    readonly index: number
    readonly volume?: number
    readonly mute?: boolean
    readonly solo?: boolean
  }>
}

// ── Engine ────────────────────────────────────────────────────────────────────

export type ScoreEngine = {
  /**
   * Start playing.
   * @param from - Where to start: the audio time of the first step and the bar it belongs to.
   *   Defaults to now, at bar 0.
   */
  readonly start:     (from?: { readonly time: number; readonly bar: number }) => void
  /**
   * Schedule no more steps.
   * @param at - Audio time at which sustained voices go quiet. Defaults to now.
   */
  readonly stop:      (at?: number) => void
  readonly dispose:   () => void
  readonly bpm:       number
  /** Current bar count (absolute, resets on stop). */
  readonly bars:      number
  /** Fires at the start of every bar, before its first step is scheduled. */
  readonly onBar:     (callback: (position: Position) => void) => void
  /**
   * Fires on every sequencer step with the zero-based step index and the
   * total step count for the cursor pattern. Use this for punchcard cursor
   * and per-step visualiser updates — much finer-grained than `onBar`.
   *
   * @example
   * ```ts
   * engine.onStep((step, stepCount) => { cursor = step / stepCount })
   * ```
   */
  readonly onStep:    (callback: (step: number, stepCount: number) => void) => void
  /** Number of steps in the cursor pattern (max pattern length across all tracks). */
  readonly stepCount: number
  /**
   * Apply surgical parameter updates to the running engine without reload.
   * Supports: `bpm`, `masterVolume`, per-track `volume` and `mute`.
   */
  readonly patch:   (props: PatchProps) => void
  /**
   * Apply a new song definition to the running engine, updating what is
   * possible without a full teardown. BPM and track volumes/mutes are applied
   * live. Pattern or track structure changes are logged as warnings — use
   * `--watch` for full reload on those changes.
   */
  readonly update:  (song: SongDefinition) => void
  /**
   * AnalyserNode tapped from the master output — use to read waveform or
   * frequency data in real time. Connected in parallel with the destination
   * so analysis does not alter the audible signal path.
   *
   * @example
   * ```ts
   * const buf = new Float32Array(engine.analyser.frequencyBinCount)
   * engine.analyser.getFloatTimeDomainData(buf)
   * ```
   */
  readonly analyser: BackendAnalyserNode
}

// ── Instrument dispatch functions ─────────────────────────────────────────────
// These replace the 14-case switch in createScoreEngine.
// Each function handles one dispatch model. All share the same signature shape.

/** Runs just before a hit or a note sounds. */
type OnHit = (position: Position) => void

const TAIL_PROPS = ['decay', 'toneDecay', 'noiseDecay', 'pitchRise', 'pitchFall', 'pitchDrop', 'clickDecay'] as const
const MIN_RENDER_SECONDS = 2
const CHANNEL_VOLUME = 0.8
const GATE_OPENS_BEFORE = 0.01
const SEEDS_PER_TRACK = 16

const percussionRenderSeconds = (props: CommonProps): number =>
  TAIL_PROPS.reduce((sum, key) => {
    const value = props[key]
    return typeof value === 'number' && value > 0 ? sum + value : sum
  }, MIN_RENDER_SECONDS)

const prerenderTrack = (
  instrumentType: InstrumentType,
  ctx: Context,
  comp: InstrumentDescriptor,
  seed: number,
): Promise<PercussionComponent> => {
  const props = comp.props as CommonProps

  // Percussion factories use 'gain'; DSL chain .volume() writes 'volume'
  const factoryProps: CommonProps = {
    ...props,
    ...(props.volume !== undefined ? { gain: props.volume } : {}),
  }

  const entry = INSTRUMENT_REGISTRY[instrumentType] as { factory: unknown; variations?: number }
  const factory = entry.factory as (ctx: Context, props: CommonProps) => PercussionComponent

  return prerenderPercussion(ctx, target => factory(target, factoryProps), {
    maxSeconds: percussionRenderSeconds(props),
    variations: entry.variations ?? 1,
    seed,
  })
}

// Model A — Percussion: rendered once before playback, one buffer source per hit
const dispatchPercussion = (
  instrumentType: InstrumentType,
  component: PercussionComponent,
  comp: InstrumentDescriptor,
  dest: GainNode,
  transport: ReturnType<typeof createTransport>,
  timing: ReturnType<typeof seqExtras>,
  onHit: OnHit,
): void => {
  const props = comp.props as CommonProps

  component.connect(dest)

  const defaultPattern = (INSTRUMENT_REGISTRY[instrumentType] as { defaultPattern?: readonly number[] }).defaultPattern ?? DEFAULT_KICK_PATTERN
  const pattern = (props.pattern ?? defaultPattern) as PatternInput

  createStepSequencer(transport, { pattern, ...timing, ...seqPatternExtras(props) }, (hit, _step, pos) => {
    if (!hit) return
    onHit(pos)
    component.trigger(pos.time)
  })
}

// Model B — Generic Synth: persistent component, triggerNote per active step
const dispatchSynth = (
  ctx: Context,
  comp: InstrumentDescriptor,
  dest: GainNode,
  transport: ReturnType<typeof createTransport>,
  timing: ReturnType<typeof seqExtras>,
  onHit: OnHit,
): void => {
  const props = comp.props as CommonProps

  const pattern = (props.pattern ?? props.sequence ?? DEFAULT_SYNTH_PATTERN) as PatternInput<number | string>

  const synthComponent = (INSTRUMENT_REGISTRY['synth'].factory as unknown as (ctx: Context, props: CommonProps) => GenericSynthComponent)(ctx, props)
  synthComponent.connect(dest)

  createStepSequencer(transport, { pattern, ...timing, ...seqPatternExtras(props) }, (val, _step, pos) => {
    const baseFreq = resolveFreq(val)
    const freq = baseFreq > 0 ? applyPitchTransforms(baseFreq, props as { pitchOffset?: number; octave?: number; scale?: { name: string; root: string } }) : 0
    if (freq <= 0) return
    onHit(pos)
    synthComponent.triggerNote(freq, pos.time)
  })
}

// Model B' — Melodic Voice: new voice instance per active step (noteOn / noteOff)
// Covers: subsynth, fmsynth, pad, rhodes, pluck, bass-303
const dispatchMelodicVoice = (
  instrumentType: InstrumentType,
  ctx: Context,
  comp: InstrumentDescriptor,
  dest: GainNode,
  transport: ReturnType<typeof createTransport>,
  timing: ReturnType<typeof seqExtras>,
  onHit: OnHit,
): void => {
  const props = comp.props as CommonProps

  const pattern = (props.pattern ?? props.notes ?? DEFAULT_SYNTH_PATTERN) as PatternInput<number | string>
  const noteDur = computeNoteDur(instrumentType, props)

  const factory = INSTRUMENT_REGISTRY[instrumentType].factory as unknown as (
    ctx: Context,
    props: CommonProps,
  ) => MelodicVoiceComponent

  createStepSequencer(transport, { pattern, ...timing, ...seqPatternExtras(props) }, (val, _step, pos) => {
    const baseFreq = resolveFreq(val)
    const freq = baseFreq > 0 ? applyPitchTransforms(baseFreq, props as { pitchOffset?: number; octave?: number; scale?: { name: string; root: string } }) : 0
    if (freq <= 0) return
    onHit(pos)

    const voiceProps: CommonProps = {
      ...props,
      frequency: freq,
      // bass-303 reads slideTime, not glide — map here so the factory receives the correct field
      ...(instrumentType === 'bass-303' && props.glide !== undefined
        ? { slideTime: props.glide as number }
        : {}),
    }

    const voice = factory(ctx, voiceProps)
    voice.connect(dest)
    voice.noteOn(pos.time)
    if (noteDur !== undefined) voice.noteOff?.(pos.time + noteDur)
  })
}

// Model C — Theremin: boot once, continuous, no step sequencer
const dispatchTheremin = (
  ctx: Context,
  comp: InstrumentDescriptor,
  dest: GainNode,
): GainNode => {
  const props = comp.props as ThereminDSLProps
  const output = ctx.createGain({ gain: 0 })
  output.connect(dest)
  const t = createTheremin(ctx, {
    ...(props.note         !== undefined && { note:         props.note }),
    ...(props.vibratoRate  !== undefined && { vibratoRate:  props.vibratoRate }),
    ...(props.vibratoDepth !== undefined && { vibratoDepth: props.vibratoDepth }),
    ...(props.gain         !== undefined && { gain:         props.gain }),
  })
  t.connect(output)
  t.start()
  return output
}

// Model C — Sax: persistent voice, setFrequency + trigger per step
const dispatchSax = (
  ctx: Context,
  comp: InstrumentDescriptor,
  dest: GainNode,
  transport: ReturnType<typeof createTransport>,
  timing: ReturnType<typeof seqExtras>,
  onHit: OnHit,
): void => {
  const props = comp.props as SaxDSLProps & { pitchOffset?: number; octave?: number; scale?: { name: string; root: string }; dur?: number; seed?: number }
  const s = createSax(ctx, {
    ...(props.note !== undefined && { note: props.note }),
    ...(props.gain !== undefined && { gain: props.gain }),
  })
  s.connect(dest)
  s.start()
  const rawPattern = props.pattern ?? ['A4', 0, 0, 0, 'A4', 0, 0, 0, 'A4', 0, 0, 0, 'A4', 0, 0, 0]
  createStepSequencer(transport, { pattern: rawPattern, ...timing, ...seqPatternExtras(props as CommonProps) }, (val: number | string, _step, pos) => {
    const baseFreq = resolveFreq(val)
    const freq = baseFreq > 0 ? applyPitchTransforms(baseFreq, props) : 0
    if (freq > 0) {
      onHit(pos)
      s.setFrequency(freq, pos.time)
      s.trigger(pos.time, props.dur ?? (props as { duration?: number }).duration ?? 0.35)
    }
  })
}

// Model D — Arp: internal step-counter state machine cycling through props.notes
const dispatchArp = (
  ctx: Context,
  comp: InstrumentDescriptor,
  dest: GainNode,
  transport: ReturnType<typeof createTransport>,
  timing: ReturnType<typeof seqExtras>,
  onHit: OnHit,
): void => {
  const props = comp.props as ArpDSLProps & { pitchOffset?: number; octave?: number; scale?: { name: string; root: string }; seed?: number }
  const notes = props.notes
  const notesIn = (props as { readonly notesIn?: (bar: number) => typeof notes }).notesIn ?? (() => notes)
  const pick  = ARPEGGIOS[props.mode ?? 'up'] ?? ARPEGGIOS['up']
  const rate  = props.rate ?? 1

  if (notes.length === 0 && !('notesIn' in props)) {
    console.error('[score-engine] arp: notes array is empty — track skipped')
    return
  }

  // HARDWARE BOUNDARY: remembers the count of hits up to a step. It is the same wherever the song started.
  const arpState = { step: -1, hits: 0 }
  const isHit = (val: number | string | undefined): boolean => (typeof val === 'string' ? resolveFreq(val) : val ?? 0) > 0
  const times = Math.max(1, Math.ceil((props as { readonly stutter?: number }).stutter ?? 1))
  const arriveAt = (step: number): void => {
    if (step === arpState.step) return
    const from = step > arpState.step ? arpState : { step: -1, hits: 0 }
    const between = Array.from({ length: step - from.step - 1 }, (_, i) => sequencer.valueAt(from.step + 1 + i))
    Object.assign(arpState, { step, hits: from.hits + times * between.filter(isHit).length })
  }

  const defaultPattern = Array.from({ length: 16 }, () => 1)
  const rawPattern = props.pattern ?? defaultPattern
  const sequencer = createStepSequencer<number | string>(transport, { pattern: rawPattern, ...timing, ...seqPatternExtras(props as CommonProps) }, (val, _step, pos) => {
    if (!isHit(val)) return
    arriveAt(sequencer.currentStep - 1)
    const notesNow = notesIn(pos.bar)
    const place = Math.floor(arpState.hits / rate)
    arpState.hits += 1
    if (notesNow.length === 0) return
    onHit(pos)
    const note = notesNow[pick?.(place, notesNow.length, timing.seed ?? 0) ?? 0] ?? 'C4'
    const baseFreq = resolveFreq(note)
    const freq = baseFreq > 0 ? applyPitchTransforms(baseFreq, props) : 0
    if (freq > 0) triggerSynth(ctx, pos.time, {
      wave:     props.wave ?? 'triangle',
      gain:     props.gain ?? 0.3,
      envelope: props.envelope,
    } as SynthDSLProps, freq, dest)
  })
}

/**
 * How much louder a track got by an edit. Its old volume is already in its sound.
 * An edit that adds or takes away a volume needs a new engine, and counts as no change here.
 */
export const volumeChange = (before: InstrumentDescriptor, after: InstrumentDescriptor): number => {
  const volumeOf = ({ props }: InstrumentDescriptor): number | undefined => {
    const { volume, gain } = props as { readonly volume?: number; readonly gain?: number }
    return volume ?? gain
  }
  const [old, now] = [volumeOf(before), volumeOf(after)]
  return old === undefined || now === undefined || old === 0 ? 1 : now / old
}

// ── createScoreEngine ─────────────────────────────────────────────────────────

export const createScoreEngine = async (
  song: SongDefinition,
  options: { readonly context?: Context; readonly aheadSeconds?: number } = {},
): Promise<ScoreEngine> => {
  const ctx = options.context?.withSeed(song.seed) ?? webAudioBackend.createContext({ seed: song.seed })
  // masterVolume: 0.72 — leaves headroom so simultaneous hits don't push the
  // limiter into heavy pumping. limiterCeiling -1.5 dBFS gives the compressor
  // more range before onset, reducing audible pump artifacts at pattern repeats.
  const mixer     = createMixer(ctx, { masterVolume: 0.72, limiterCeiling: -1.5 })
  const transport = createTransport(ctx, {
    bpm: song.bpm,
    ticksPerBeat: 4,
    ...(options.aheadSeconds !== undefined ? { scheduleAheadSec: options.aheadSeconds } : {}),
  })

  // ── AnalyserNode — taps master output for visualisation ─────────────────────
  // fftSize 2048 → frequencyBinCount 1024 samples; sufficient for ~20fps waveform reads.
  // Inserted in series: mixer (limiter) → analyser → ctx.destination.
  // The analyser node is transparent to audio — no coloration of the signal.
  const analyser = ctx.createAnalyser({ fftSize: 2048 })
  mixer.connect(analyser)
  analyser.connect(ctx.destination)

  // Resolve track descriptors — handles InstrumentDescriptor, ChainablePart, and TrackComponent
  const descriptors = resolveTracks(song)
  warnUnheard(song)
  const seedOf = (desc: InstrumentDescriptor): number => (desc.props as { readonly seed?: number }).seed ?? song.seed

  // Pre-decode all sample buffers before wiring sequencers
  // Keys: descriptor id → decoded BackendBuffer
  type BackendBuffer = Awaited<ReturnType<typeof decodeSample>>
  const sampleBuffers = new Map<string, BackendBuffer>()

  await Promise.all(
    descriptors
      .filter(d => d.instrumentType === 'sample')
      .map(async (d) => {
        const props = d.props as SampleProps
        const raw = readFileSync(props.path)
        const arrayBuffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
        const buf = await decodeSample(ctx, arrayBuffer)
        sampleBuffers.set(d.id, buf)
      }),
  )

  const percussion = await Promise.all(
    descriptors.map((desc, i) => PERCUSSION_REGISTRY_TYPES.has(desc.instrumentType as InstrumentType)
      ? prerenderTrack(desc.instrumentType as InstrumentType, ctx, desc, seedOf(desc) + i * SEEDS_PER_TRACK)
      : Promise.resolve(undefined)),
  )

  const effectChains = descriptors.map(({ props }) => buildEffectsChain(ctx, (props as { readonly effects?: ReadonlyArray<EffectDescriptor> }).effects, song.bpm))

  const setTempo = (bpm: number): void => {
    transport.setBPM(bpm)
    effectChains.flat().forEach(followTempo(bpm))
  }

  // Per-track channel + input node — pure map, no push
  const channelInputs: GainNode[] = descriptors.map((comp, i) => {
    const { pan: channelPan, eq } = comp.props as { readonly pan?: number; readonly eq?: EQProps }
    const channel = mixer.addChannel({
      name: comp.instrumentType,
      effects: (effectChains[i] ?? []).map(({ component }) => component),
      volume: CHANNEL_VOLUME * comp.trackVolume,
      ...(channelPan !== undefined ? { pan: channelPan } : {}),
      ...(eq !== undefined ? { eq } : {}),
    })
    if (comp._solo) channel.setSolo(true)
    return channel.input as unknown as GainNode
  })

  const silence = (bar: number, time?: number): void => {
    descriptors.forEach((_, i) => { mixer.getChannel(i)?.setMute(isSilent(i, bar), time) })
  }

  // Mutes set by hand while the song plays win over `.mute()` in the song.
  const mutedByHand = new Map<number, boolean>()
  const isSilent = (i: number, bar: number): boolean => {
    const track = descriptors[i]
    return track === undefined
      || (mutedByHand.get(i) ?? track._mute === true)
      || !isInRange(track, bar)
      || muteEnvelope(bar, song.arrangement, track.id)
  }
  silence(0)

  // ── Choke group registry ─────────────────────────────────────────────────────
  // Hardware-boundary exception: mutable Map — built once at engine startup, never replaced.
  // Maps chokeGroup name → array of channel indices in that group.
  const chokeGroupMap = new Map<string, number[]>()
  descriptors.forEach((desc, i) => {
    if (!desc._chokeGroup) return
    const peers = chokeGroupMap.get(desc._chokeGroup) ?? []
    chokeGroupMap.set(desc._chokeGroup, [...peers, i])
  })

  // Each track of a choke group plays through a gate of its own, so a choke never touches its mute.
  const chokeGates = descriptors.map((desc, i) => {
    const input = channelInputs[i]
    if (!desc._chokeGroup || input === undefined) return undefined
    const gate = ctx.createGain({ gain: 1 })
    gate.connect(input)
    return { gate, state: { open: true, closedAt: -Infinity, hitAt: -Infinity } }
  })

  const isHeard = (i: number, bar: number): boolean =>
    !isSilent(i, bar) && (mixer.getChannel(i)?.solo === true || !descriptors.some((_, other) => mixer.getChannel(other)?.solo === true))

  // Tracks that hit together sound together, whichever comes first in the song.
  const closeGate = (index: number, time: number): void => {
    const choke = chokeGates[index]
    if (!choke?.state.open || choke.state.hitAt === time) return
    Object.assign(choke.state, { open: false, closedAt: time })
    choke.gate.setGain(0, time)
  }

  const openGate = (index: number, time: number): void => {
    const choke = chokeGates[index]
    if (choke === undefined) return
    const { open, closedAt } = choke.state
    const opensAt = Math.max(0, time - GATE_OPENS_BEFORE)
    Object.assign(choke.state, { open: true, hitAt: time })
    if (open) return
    if (closedAt > opensAt) choke.gate.cancelScheduledValues(opensAt)
    choke.gate.setGain(1, opensAt)
  }

  // A hit cuts off whatever still sounds in the other tracks of its group.
  const applyChoke = (myIndex: number, groupName: string, time: number, bar: number): void => {
    if (!isHeard(myIndex, bar)) return
    for (const idx of chokeGroupMap.get(groupName) ?? []) {
      if (idx !== myIndex) closeGate(idx, time)
    }
    openGate(myIndex, time)
  }

  // ── Wire step sequencers per track ─────────────────────────────────────────
  // INSTRUMENT_REGISTRY dispatch replaces the previous 14-case switch.
  // Unknown instrument types throw createScoreError (guard at top of loop body).

  // Voices with no steps: silent until the engine starts.
  const drones: GainNode[] = []

  descriptors.forEach((comp, i) => {
    const dest = chokeGates[i]?.gate ?? channelInputs[i]
    if (!dest) return

    const timing = seqExtras(comp.props as CommonProps, seedOf(comp))
    const instrumentType = comp.instrumentType
    const onHit: OnHit = pos => { if (comp._chokeGroup) applyChoke(i, comp._chokeGroup, pos.time, pos.bar) }

    // ── sample — pre-decoded buffer path (not in INSTRUMENT_REGISTRY) ─────────
    if (instrumentType === 'sample') {
      const props = comp.props as SampleProps & { seed?: number }
      const buf = sampleBuffers.get(comp.id)
      if (!buf) return
      const player = createSamplePlayer(ctx, buf, {
        loop: props.loop ?? false,
        playbackRate: props.rate ?? 1.0,
        gain: props.volume ?? 1.0,
      })
      player.connect(dest)
      const pattern = props.pattern ?? [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
      createStepSequencer(transport, { pattern, ...timing, ...seqPatternExtras(props as CommonProps) }, (hit, _step, pos) => {
        if (hit) {
          onHit(pos)
          player.start(pos.time)
        }
      })
      return
    }

    // ── Unknown instrument guard ───────────────────────────────────────────────
    if (!(instrumentType in INSTRUMENT_REGISTRY)) {
      throw createScoreError(`Unknown instrument type: '${instrumentType}'. Check spelling or registry.`)
    }

    // ── Model A — Percussion ─────────────────────────────────────────────────
    const drum = percussion[i]
    if (drum) {
      dispatchPercussion(instrumentType, drum, comp, dest, transport, timing, onHit)
      return
    }

    // ── Model B — Generic Synth ──────────────────────────────────────────────
    if (instrumentType === 'synth') {
      dispatchSynth(ctx, comp, dest, transport, timing, onHit)
      return
    }

    // ── Model B' — Melodic Voice (new voice per step) ────────────────────────
    if (MELODIC_VOICE_TYPES.has(instrumentType)) {
      dispatchMelodicVoice(instrumentType, ctx, comp, dest, transport, timing, onHit)
      return
    }

    // ── Model C — Theremin (continuous, no step sequencer) ───────────────────
    if (instrumentType === 'theremin') {
      drones.push(dispatchTheremin(ctx, comp, dest))
      return
    }

    // ── Model C — Sax (persistent voice + per-step trigger) ──────────────────
    if (instrumentType === 'sax') {
      dispatchSax(ctx, comp, dest, transport, timing, onHit)
      return
    }

    // ── Model D — Arp (state machine cycling through notes) ──────────────────
    if (instrumentType === 'arp') {
      dispatchArp(ctx, comp, dest, transport, timing, onHit)
      return
    }
  })

  // ── Mutes and fades, worked out again at every bar ──────────────────────────

  // At an unknown level the next bar sets it.
  const UNKNOWN = NaN
  const levelNow = descriptors.map(() => 1)
  const fullLevel = descriptors.map(desc => CHANNEL_VOLUME * desc.trackVolume)
  transport.onBar(({ bar, time }) => {
    silence(bar, time)
    const barSeconds = (60 / transport.bpm) * 4
    descriptors.forEach((desc, i) => {
      const [from, to] = [fadeLevel(desc, bar), fadeLevel(desc, bar + 1)]
      if (from === 1 && to === 1 && levelNow[i] === 1) return
      const full = fullLevel[i] ?? CHANNEL_VOLUME
      mixer.getChannel(i)?.scheduleFade(from * full, to * full, time, time + barSeconds)
      levelNow[i] = to
    })
  })

  // ── Cursor step sequencer — fires per step for punchcard + visualiser sync ───
  // Uses max pattern length across tracks (min 8) so the cursor covers all tracks.
  // All-ones pattern means every step triggers the callback regardless of track hits.
  const cursorStepCount = Math.max(
    ...descriptors.map(d => {
      const { pattern } = d.props as { readonly pattern?: PatternInput }
      return Array.isArray(pattern) ? pattern.length : pattern === undefined ? 0 : 16
    }),
    8,
  )
  const cursorPattern = Array.from({ length: cursorStepCount }, () => 1)
  const stepCallbacks: Array<(step: number, stepCount: number) => void> = []
  createStepSequencer(transport, { pattern: cursorPattern }, (_val, step, _pos) => {
    stepCallbacks.forEach(cb => { cb(step, cursorStepCount); })
  })

  return {
    start:     (from) => {
      if (from !== undefined) transport.seek(from.bar)
      transport.play(from?.time)
      drones.forEach(drone => { drone.setGain(1, from?.time) })
    },
    stop:      (at) => {
      transport.stop()
      drones.forEach(drone => { drone.setGain(0, at) })
    },
    dispose:   () => {
      transport.dispose()
      mixer.dispose()
      if (options.context === undefined) ctx.close().catch(() => {})
    },
    get bpm()  { return transport.bpm },
    get bars() { return transport.position.bar },
    onBar:  (callback) => { transport.onBar(callback) },
    onStep: (callback: (step: number, stepCount: number) => void) => {
      stepCallbacks.push(callback)
    },
    get stepCount() { return cursorStepCount },
    analyser,

    patch: (props: PatchProps): void => {
      if (props.bpm !== undefined) setTempo(props.bpm)
      if (props.masterVolume !== undefined) mixer.setMasterVolume(props.masterVolume)
      if (props.tracks) {
        for (const t of props.tracks) {
          const channel = mixer.getChannel(t.index)
          if (!channel) continue
          const track = descriptors[t.index]
          if (t.volume !== undefined && track !== undefined) {
            fullLevel[t.index] = t.volume
            channel.cancelFade()
            channel.setVolume(t.volume * fadeLevel(track, transport.position.bar))
            levelNow[t.index] = UNKNOWN
          }
          if (t.mute   !== undefined) {
            mutedByHand.set(t.index, t.mute)
            channel.setMute(isSilent(t.index, transport.position.bar))
          }
          if (t.solo   !== undefined) channel.setSolo(t.solo)
        }
      }
    },

    update: (nextSong: SongDefinition): void => {
      // Apply BPM diff
      if (nextSong.bpm !== transport.bpm) setTempo(nextSong.bpm)

      // Cancel any in-progress fade ramps before applying the new song's parameters.
      // Without this, a stale linearRampToValueAtTime from a previous fadeIn/fadeOut
      // persists on the channel's volumeGain AudioParam and overrides the new volume.
      descriptors.forEach((_desc, i) => {
        mixer.getChannel(i)?.cancelFade()
        levelNow[i] = UNKNOWN
      })

      // Apply per-track volume/mute diffs
      const nextDescriptors = resolveTracks(nextSong)

      nextDescriptors.forEach((nextDesc, i) => {
        const curDesc = descriptors[i]
        if (!curDesc || curDesc.instrumentType !== nextDesc.instrumentType) {
          // Track structure changed — cannot patch live
          return
        }
        const channel = mixer.getChannel(i)
        if (!channel) return
        const level = CHANNEL_VOLUME * nextDesc.trackVolume * volumeChange(curDesc, nextDesc)
        if (level === fullLevel[i]) return
        fullLevel[i] = level
        channel.setVolume(level)
      })
    },
  }
}
