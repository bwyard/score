import type { PartDescriptor } from './chain.types.js'

type Props = Readonly<Record<string, unknown>>

/** Props that have a chain method. Both spellings end up in the same field, so they can be mixed. */
const CHAIN_FIELDS: Readonly<Record<string, string>> = {
  pattern:  '_pattern',
  sequence: '_pattern',
  notes:    '_notes',
  effects:  '_effects',
  volume:   '_volume',
  gain:     '_volume',
  pan:      '_pan',
  envelope: '_adsr',
  adsr:     '_adsr',
  ampAdsr:  '_adsr',
  duration: '_dur',
  dur:      '_dur',
  swing:    '_swing',
  humanize: '_humanize',
  degrade:  '_degrade',
}

/** `gain` is how loud the instrument is, `volume` how loud its track is, so a part with both has their product. */
const bothLevels = ({ gain, volume }: Props): Partial<PartDescriptor> =>
  typeof gain === 'number' && typeof volume === 'number' ? { _volume: gain * volume } : {}

/**
 * Turn an instrument's props object into part fields, so
 * `Kick({ pattern, volume: 0.9 })` and `Kick().volume(0.9)` build the same kind of part.
 *
 * @param props - Props as written in the song.
 * @returns Part fields to pass to `createPart`.
 */
export const fromProps = (props: object): Partial<PartDescriptor> => {
  const given = Object.entries(props as Props).filter(([, value]) => value !== undefined)
  return {
    ...Object.fromEntries(given.flatMap(([key, value]) => {
      const field = CHAIN_FIELDS[key]
      return field === undefined ? [] : [[field, value]]
    })),
    ...bothLevels(props as Props),
    props: Object.fromEntries(given.filter(([key]) => !(key in CHAIN_FIELDS))),
  }
}
