import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RevenueGroupTable } from './RevenueGroupTable'
import type { RevenueGroup } from '@/api/types'
import deSettings from '../../../../locales/de/settings.json'

vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }))
vi.mock('@/components/RevenueGroupRowActions', () => ({
  RevenueGroupRowActions: () => null,
  SetDefaultRevenueGroupButton: () => null,
}))

const group = (id: number, tax_rate: number): RevenueGroup => ({
  id,
  name: `G${id}`,
  tax_rate,
  account_number: '4000',
  is_default: false,
  is_active: true,
  catalog_item_count: 0,
  margin_rule_count: 0,
})

afterEach(cleanup)

describe('RevenueGroupTable tax rate', () => {
  it('formats rates de-AT with a space before the percent sign', () => {
    render(<RevenueGroupTable groups={[group(1, 20.5), group(2, 20), group(3, 0), group(4, 13)]} />)
    const cells = screen.getAllByRole('row').map((row) => row.querySelectorAll('td')[1]?.textContent)
    expect(cells.slice(1)).toEqual(['20,5 %', '20 %', '0 %', '13 %'])
  })

  it.each([
    [205, '205 %'],
    [12.001, '12,001 %'],
    [-5, '-5 %'],
  ])('keeps the invalid-rate marker and the stored value for %s', (rate, text) => {
    render(<RevenueGroupTable groups={[group(1, rate)]} />)
    const cell = screen.getAllByRole('row')[1].querySelectorAll('td')[1]
    expect(cell.textContent).toBe(`${text} ${deSettings.revenueGroups.table.invalidRate}`)
  })
})

describe('RevenueGroupTable missing assignment (AUT-2599)', () => {
  it('shows the red "Fehlt bei" line with a "Zuordnung öffnen" link to the accounting profile', () => {
    const assignments = new Map([[1, { missing: [{ id: 'le-1', name: 'Werkstatt Nord' }], deviating: [] }]])
    render(
      <MemoryRouter>
        <RevenueGroupTable groups={[group(1, 20)]} assignments={assignments as never} canEditMapping />
      </MemoryRouter>,
    )
    expect(screen.getByText('Fehlt bei Werkstatt Nord')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'Zuordnung öffnen: Werkstatt Nord' })
    expect(link).toHaveTextContent(deSettings.revenueGroups.table.openMapping)
    expect(link).toHaveAttribute('href', '/settings/finance?subtab=accounting-export&legalEntityId=le-1')
  })

  it('shows the differing profile account instead of "assigned" (AUT-3466)', () => {
    const entity = { id: 'le-1', name: 'Werkstatt Nord' }
    const assignments = new Map([[1, { missing: [], deviating: [{ entity, account: '4005' }] }]])
    render(
      <MemoryRouter>
        <RevenueGroupTable groups={[group(1, 20)]} assignments={assignments as never} canEditMapping />
      </MemoryRouter>,
    )
    expect(screen.getByText('Werkstatt Nord: Abweichend, Profil 4005')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Zuordnung öffnen: Werkstatt Nord' })).toBeInTheDocument()
    expect(screen.queryByText(deSettings.revenueGroups.table.assigned)).not.toBeInTheDocument()
  })

  it('names the company without a mapping link when the user may not edit the mapping (AUT-3473)', () => {
    const entity = { id: 'le-1', name: 'Werkstatt Nord' }
    const assignments = new Map([[1, { missing: [entity], deviating: [] }]])
    render(
      <MemoryRouter>
        <RevenueGroupTable groups={[group(1, 20)]} assignments={assignments as never} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('columnheader', { name: deSettings.revenueGroups.table.assignment })).toBeInTheDocument()
    expect(screen.getByText('Fehlt bei Werkstatt Nord')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('shows no text and no link for an assigned group', () => {
    const assignments = new Map([[1, { missing: [], deviating: [] }]])
    render(
      <MemoryRouter>
        <RevenueGroupTable groups={[group(1, 20)]} assignments={assignments as never} canEditMapping />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('link', { name: /Zuordnung öffnen/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/Fehlt bei/)).not.toBeInTheDocument()
  })
})
