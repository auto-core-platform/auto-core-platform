// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { inventoryKeys } from './inventory'
import { laborKeys } from './labor'
import { marginRuleKeys } from './margin-rules'
import { invoiceKeys } from './sales'
import { workshopKeys } from './workshop'

const QUERY_KEY_USAGE = /(?:queryKey\s*:\s*|setQueryData\s*\()\s*(\[[\s\S]*?\])/g

const apiSources = import.meta.glob<string>(['./**/*.ts', '!./generated/**'], {
  query: '?raw',
  eager: true,
  import: 'default',
})

function isProductionApiModule(modulePath: string) {
  return !modulePath.endsWith('.test.ts') && !modulePath.endsWith('.test.tsx')
}

function hardcodedQueryKeyUsages(source: string) {
  return [...source.matchAll(QUERY_KEY_USAGE)]
    .map((match) => match[1]?.replace(/\s+/g, ' ').trim())
    .filter((snippet): snippet is string => Boolean(snippet) && /['"`]/.test(snippet))
}

describe('invoiceKeys', () => {
  it('keeps invoice detail keys on the invoices prefix so invoice screens stay cache-aligned', () => {
    expect(invoiceKeys.all).toEqual(['invoices'])
    expect(invoiceKeys.detail('inv-1')).toEqual(['invoices', 'inv-1'])
  })
})

describe('laborKeys', () => {
  it('uses one factory for catalog search and settings operations under the labor prefix', () => {
    expect(laborKeys.all).toEqual(['labor'])
    expect(laborKeys.search('brake pads', 'wo-1')).toEqual(['labor', 'search', 'brake pads', 'wo-1'])
    expect(laborKeys.categories()).toEqual(['labor', 'categories'])
    expect(laborKeys.operation('op-1')).toEqual(['labor', 'operation', 'op-1'])
  })

  it('does not export a second laborKeys factory from workshop', async () => {
    const workshopApi = await import('./workshop')
    expect(workshopApi).not.toHaveProperty('laborKeys')
  })
})

describe('workshop and inventory factory keys', () => {
  it('identifies workshop order list and detail screens', () => {
    expect(workshopKeys.orders()).toEqual(['workshop', 'orders'])
    expect(workshopKeys.order('wo-1')).toEqual(['workshop', 'order', 'wo-1'])
  })

  it('identifies inventory lists so PO receipt can refresh stock screens', () => {
    expect(inventoryKeys.all).toEqual(['inventory'])
  })
})

describe('marginRuleKeys', () => {
  it('scopes margin rules and price jump threshold keys', () => {
    expect(marginRuleKeys.all).toEqual(['margin-rules'])
    expect(marginRuleKeys.list()).toEqual(['margin-rules', 'list'])
    expect(marginRuleKeys.threshold()).toEqual(['margin-rules', 'threshold'])
  })
})

describe('src/api query-key usage', () => {
  it('does not hardcode query key arrays outside factories', () => {
    const violations = Object.entries(apiSources)
      .filter(([modulePath]) => isProductionApiModule(modulePath))
      .flatMap(([modulePath, source]) =>
        hardcodedQueryKeyUsages(source).map((snippet) => `${modulePath}: ${snippet}`),
      )

    expect(violations).toEqual([])
  })
})
