import { render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { invoiceColumns } from '@/components/finance/receivables-columns'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { parseReceivablesFilter, receivablesFilterQuery } from '@/lib/receivables-filter'
import { ReceivablesFilterBar } from '@/components/finance/receivables-filter-bar'

const state = vi.hoisted(() => ({ visible: false }))
vi.mock('./use-dunning-visible', () => ({ useDunningVisible: () => state.visible }))
vi.mock('../use-receivables-scope', () => ({ useReceivablesScope: () => ({ sites: [], companies: [] }) }))

describe('dunning in the open items', () => {
  beforeAll(async () => {
    await ensureNamespaceLoaded('finance')
  })

  it('adds the column only while dunning is visible, in front of the amount', () => {
    const t = i18n.getFixedT(null, 'finance')
    const off = invoiceColumns(t).map((column) => column.id)
    const on = invoiceColumns(t, { dunning: true }).map((column) => column.id)
    expect(off).not.toContain('dunning')
    expect(on).toEqual([...off.slice(0, -1), 'dunning', off.at(-1)])
  })

  it('shows the level and block filter only while dunning is visible', () => {
    const level = i18n.t('finance:receivables.filters.dunningLevel') as string
    const bar = () => <ReceivablesFilterBar filter={{}} onChange={() => {}} onSearchChange={() => {}} />
    state.visible = false
    const view = render(bar())
    expect(screen.queryByRole('combobox', { name: level })).toBeNull()
    state.visible = true
    view.rerender(bar())
    expect(screen.getByRole('combobox', { name: level })).toBeTruthy()
  })

  it('keeps level and block in the URL and the API query and drops unknown values', () => {
    const filter = parseReceivablesFilter(new URLSearchParams('dunningLevel=2&dunningBlocked=true'))
    expect(receivablesFilterQuery(filter).toString()).toBe('dunningLevel=2&dunningBlocked=true')
    expect(parseReceivablesFilter(new URLSearchParams('dunningLevel=9&dunningBlocked=no'))).toEqual({})
  })
})
