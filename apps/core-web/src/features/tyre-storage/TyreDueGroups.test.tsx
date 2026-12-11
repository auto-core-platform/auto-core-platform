import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { TyreSet } from '@/api/tyre-storage'
import { deInventory } from '@/test/de-inventory'
import { registerGermanUiForTests } from '@/test/german-ui'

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

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function renderGroups() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TyreDueGroups rows={ROWS} now={new Date('2026-12-11T09:00:00.000Z')} isLoading={false} />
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

  it('previews the selection, lists skipped customers and sends only the sendable sets', async () => {
    state.fetchWithAuth.mockImplementation(async (url: string) =>
      url.endsWith('/reminders/preview')
        ? json({
            sendableIds: ['a'],
            skipped: [{ tyreSetId: 'b', reason: 'NO_CONSENT' }],
            sample: { subject: 'Erinnerung: Reifenwechsel', text: 'Sehr geehrte Frau Muster' },
          })
        : json({ sentIds: ['a'], skipped: [{ tyreSetId: 'b', reason: 'NO_CONSENT' }] }),
    )
    renderGroups()

    fireEvent.click(screen.getByRole('checkbox', { name: copy.selectRow.replace('{{label}}', 'W-1A') }))
    fireEvent.click(screen.getByRole('checkbox', { name: copy.selectRow.replace('{{label}}', 'W-2B') }))
    expect(screen.getByText('2 ausgewählt')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: copy.send }))

    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('1 Kunde wird benachrichtigt.')).toBeInTheDocument()
    expect(within(dialog).getByText(copy.reasons.NO_CONSENT)).toBeInTheDocument()
    expect(within(dialog).getByText('Sehr geehrte Frau Muster')).toBeInTheDocument()
    expect(JSON.parse(state.fetchWithAuth.mock.calls[0][1].body)).toEqual({ tyreSetIds: ['a', 'b'] })

    fireEvent.click(within(dialog).getByRole('button', { name: copy.confirm.replace('{{count}}', '1') }))

    expect(await within(dialog).findByText('1 Erinnerung versendet.')).toBeInTheDocument()
    expect(JSON.parse(state.fetchWithAuth.mock.calls[1][1].body)).toEqual({ tyreSetIds: ['a'] })
    fireEvent.click(within(dialog).getByRole('button', { name: copy.close }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('0 ausgewählt')).toBeInTheDocument()
  })

  it('shows a preview error and keeps sending disabled', async () => {
    state.fetchWithAuth.mockResolvedValue(json({ message: 'boom' }, 500))
    renderGroups()

    fireEvent.click(screen.getByRole('checkbox', { name: copy.selectRow.replace('{{label}}', 'W-1A') }))
    fireEvent.click(screen.getByRole('button', { name: copy.send }))

    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText(copy.previewError)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: copy.confirm.replace('{{count}}', '0') })).toBeDisabled()
  })

  it('keeps the send button disabled until a set is selected and selects all rows', async () => {
    renderGroups()

    expect(screen.getByRole('button', { name: copy.send })).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: copy.selectAll }))
    expect(screen.getByText('3 ausgewählt')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.send })).toBeEnabled()
  })

  it('offers no selection or send to a role without the tyre set update permission', () => {
    state.role = 'TECH'
    renderGroups()

    expect(screen.queryByRole('button', { name: copy.send })).not.toBeInTheDocument()
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
  })
})
