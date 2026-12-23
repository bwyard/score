import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const docs = readdirSync(new URL('../../../docs', import.meta.url))
  .filter(name => name.endsWith('.md'))
  .map(name => read(`../../../docs/${name}`))
  .join('\n')
const { exports: entries } = JSON.parse(read('../package.json')) as { readonly exports: Readonly<Record<string, unknown>> }

describe('the docs', () => {
  it.each(Object.keys(entries).filter(entry => entry !== '.'))('describe the public entry %s', entry => {
    expect(docs).toContain(`@score/cli${entry.slice(1)}`)
  })
})
