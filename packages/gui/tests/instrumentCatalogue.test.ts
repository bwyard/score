import { runInNewContext } from 'node:vm'
import { describe, it, expect } from 'vitest'
import * as dsl from '@score/dsl'
import { INSTRUMENT_GROUPS, instrumentSnippet, instrumentVarName } from '../src/renderer/lib/instrumentCatalogue.js'
import { controlsFor } from '../src/renderer/components/shared/InstrumentPanel.js'

type Part = Readonly<Record<string, unknown>> & { readonly instrumentType: string }

const evaluate = (type: string): Part => runInNewContext(instrumentSnippet(type) ?? '', { ...dsl }) as Part

const entries = INSTRUMENT_GROUPS.flatMap(group => group.instruments)

describe('instrument catalogue', () => {
  it.each(entries)('$label inserts an instrument of type $type', ({ type }) => {
    expect(evaluate(type).instrumentType).toBe(type)
  })

  it.each(entries)('$label gets a readable variable name', ({ type }) => {
    expect(instrumentVarName(type)).toMatch(/^[a-z][A-Za-z]*$/)
  })

  it('keeps the whole instrument name in the variable name', () => {
    expect(instrumentVarName('kickHardstyle')).toBe('kickHardstyle')
    expect(instrumentVarName('bass-303')).toBe('bass')
  })
})

describe('instrument panel controls', () => {
  const sliders = entries.flatMap(({ type }) =>
    controlsFor(type).flatMap(control =>
      control.kind === 'slider' ? [{ type, ...control }] : []))

  it.each(sliders)('$type accepts .$method() across its range', ({ type, method, min, max, default: initial }) => {
    const part = evaluate(type)
    const call = part[method]
    expect(call).toBeTypeOf('function')
    for (const value of [min, initial, max]) {
      expect(() => (call as (v: number) => unknown)(value)).not.toThrow()
    }
  })

  it.each(['bass-303', 'hihatopen808', 'clap909', 'supersaw'])('%s has its own controls', type => {
    expect(controlsFor(type)).not.toBe(controlsFor('unknown-instrument'))
  })
})
