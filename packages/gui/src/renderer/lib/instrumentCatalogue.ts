// instrumentCatalogue.ts — instruments offered by the picker and the code each one inserts.
//
// Types must match INSTRUMENT_REGISTRY keys in @score/instruments exactly.
// Only chain API instruments belong here: the mixer and instrument panel edit songs by
// adding chain methods, which Synth, Arp, Theremin, Sax and Sample do not have.

/** One instrument in the picker. */
export type InstrumentEntry = {
  readonly label:   string
  readonly type:    string
  /** Song code inserted when the instrument is picked. */
  readonly snippet: string
}

/** A titled group of instruments in the picker. */
export type InstrumentGroup = {
  readonly title:       string
  readonly instruments: readonly InstrumentEntry[]
}

/**
 * Instruments offered by the picker, grouped by category.
 *
 * @example
 * ```ts
 * INSTRUMENT_GROUPS.map(group => group.title) // ['Drums', 'Bass', 'Synths']
 * ```
 */
export const INSTRUMENT_GROUPS: readonly InstrumentGroup[] = [
  {
    title: 'Drums',
    instruments: [
      { label: 'Kick 808',       type: 'kick808',       snippet: 'Kick808(4).decay(0.7).volume(0.8)' },
      { label: 'Kick 909',       type: 'kick909',       snippet: 'Kick909(4).decay(0.6).volume(0.8)' },
      { label: 'Kick Hardstyle', type: 'kickHardstyle', snippet: 'KickHardstyle(4).decay(0.8).volume(0.8)' },
      { label: 'Kick Hardcore',  type: 'kickHardcore',  snippet: 'KickHardcore(4).decay(0.15).volume(0.8)' },
      { label: 'Kick',           type: 'kick',          snippet: 'Kick(4).volume(0.8)' },
      { label: 'Snare 909',      type: 'snare909',      snippet: 'Snare909(2).decay(0.2).volume(0.6)' },
      { label: 'Snare',          type: 'snare',         snippet: 'Snare(2).volume(0.6)' },
      { label: 'Clap 909',       type: 'clap909',       snippet: 'Clap909(2).volume(0.5)' },
      { label: 'Hi-Hat 808',     type: 'hihat808',      snippet: 'Hihat808(8).decay(0.08).volume(0.3)' },
      { label: 'Open Hat 808',   type: 'hihatopen808',  snippet: 'HihatOpen808(2).decay(0.35).volume(0.3)' },
      { label: 'Hi-Hat',         type: 'hihat',         snippet: 'HiHat(8).volume(0.3)' },
      { label: 'Cowbell 808',    type: 'cowbell808',    snippet: 'Cowbell808(2).decay(0.3).volume(0.45)' },
    ],
  },
  {
    title: 'Bass',
    instruments: [
      { label: 'Bass 303',    type: 'bass-303', snippet: "Bass303('A2').cutoff(600).resonance(0.4).volume(0.6)" },
      { label: 'Wobble Bass', type: 'wobble',   snippet: "WobbleBass('A1').volume(0.6)" },
      { label: 'Sub Synth',   type: 'subsynth', snippet: "SubSynth('C3').filter(1200).volume(0.6)" },
    ],
  },
  {
    title: 'Synths',
    instruments: [
      { label: 'Supersaw', type: 'supersaw', snippet: "SuperSaw('C4').reverb(0.2).volume(0.5)" },
      { label: 'Pad',      type: 'pad',      snippet: "Pad('A3').attack(0.3).reverb(0.3).volume(0.5)" },
      { label: 'FM Synth', type: 'fmsynth',  snippet: "FMSynth('C3').attack(0.01).release(0.4).volume(0.6)" },
      { label: 'Rhodes',   type: 'rhodes',   snippet: "Rhodes('C4').reverb(0.15).volume(0.6)" },
      { label: 'Pluck',    type: 'pluck',    snippet: "Pluck('C3').volume(0.6)" },
    ],
  },
]

const SNIPPETS: ReadonlyMap<string, string> = new Map(
  INSTRUMENT_GROUPS.flatMap(group => group.instruments.map(({ type, snippet }) => [type, snippet] as const)),
)

/**
 * Song code to insert for an instrument type.
 *
 * @param type - Registry key, e.g. `'clap909'`.
 * @returns A chain expression, or `undefined` for types that are not in the catalogue.
 *
 * @example
 * ```ts
 * instrumentSnippet('clap909') // "Clap909(2).volume(0.5)"
 * ```
 */
export const instrumentSnippet = (type: string): string | undefined =>
  SNIPPETS.get(type)

/**
 * Preferred variable name for an instrument type: the type without its model number.
 *
 * @param type - Registry key, e.g. `'bass-303'`.
 * @returns A valid identifier, e.g. `'bass'`.
 *
 * @example
 * ```ts
 * instrumentVarName('hihatopen808') // 'hihatopen'
 * ```
 */
export const instrumentVarName = (type: string): string =>
  type.replace(/[^A-Za-z]/g, '')
