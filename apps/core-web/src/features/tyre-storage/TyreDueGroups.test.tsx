import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { TyreSet } from '@/api/tyre-storage'
import { deInventory } from '@/test/de-inventory'
import { registerGermanUiForTests } from '@/test/german-ui'

import deCommon from '../../../../../locales/de/common.json'
import { TyreDueGroups } from './TyreDueGroups'

const state = vi.hoisted(() => ({ role: 'SALES' as 'SALES' | 'TECH', fetchWithAuth: vi.fn() }))

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role) }
})
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: state.fetchWithAuth,
}))

const copy = deInventory.tyreStorage.list.due.reminder

function row(id: string, plate: string, extra: Partial<TyreSet> = {}): TyreSet {
  return {
    id,
    number: `TS-${id}`,
    customerId: `c-${id}`,
    siteId: 's1',
    label: `Winter ${plate}`,
    season: 'WINTER',
    tyreCount: 4,
    rimType: 'ALLOY',
    dotCodes: [],
    status: 'IN_STORAGE',
    storedSince: '2026-01-01',
    plannedSwapOn: '2026-12-05',
    binLabel: null,
    customerName: `Kunde ${plate}`,
    vehiclePlate: plate,
    customerPhone: null,
    customerEmail: `${id}@example.test`,
    nextWorkshopOrder: null,
    ...extra,
  } as TyreSet
}

const ROWS = [row('a', 'W-1A'), row('b', 'W-2B'), row('c', 'W-3C', { swapRemindedAt: '2026-12-09T08:00:00.000Z' })]

function renderGroups(rows = ROWS) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TyreDueGroups rows={rows} now={new Date('2026-12-11T09:00:00.000Z')} isLoading={false} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('TyreDueGroups swap reminder (AUT-2100)', () => {
  registerGermanUiForTests()
  beforeEach(() => {
    state.role = 'SALES'
    state.fetchWithAuth.mockReset()
  })
  afterEach(cleanup)

  it('shows "erinnert am" on a set that was already reminded', () => {
    renderGroups()

    expect(screen.getByText(copy.remindedAt.replace('{{date}}', '09.12.2026'))).toBeInTheDocument()
  })

  it('keeps the send button disabled until a set is selected and selects all rows', async () => {
    renderGroups()

    expect(screen.getByRole('button', { name: copy.send })).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: copy.selectAll }))
    expect(screen.getByText('3 ausgewählt')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.send })).toBeEnabled()
  })

  it('offers the further numbers of a customer as call links (AUT-4905)', () => {
    renderGroups([
      row('a', 'W-1A', { customerPhone: '0664 1000001', customerFurtherPhones: [{ phone: '0316 555123', kind: 'WORK' as const, note: 'ab 17 Uhr' }] }),
      row('b', 'W-2B', { customerPhone: '0664 1000002' }),
    ])

    expect(screen.getByRole('link', { name: '0664 1000002' })).toBeInTheDocument()
    // Only the customer with a second number gets the button.
    fireEvent.click(screen.getByRole('button', { name: deCommon.customerPhones.others }))
    const numbers = screen.getByRole('dialog', { name: deCommon.customerPhones.others })
    expect(within(numbers).getByRole('link', { name: /0316 555123/ })).toHaveAttribute('href', 'tel:0316555123')
  })

  it('offers no selection or send to a role without the tyre set update permission', () => {
    state.role = 'TECH'
    renderGroups()

    expect(screen.queryByRole('button', { name: copy.send })).not.toBeInTheDocument()
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
  })
})
