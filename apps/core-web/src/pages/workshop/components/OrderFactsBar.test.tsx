import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { workshopCheckInKeys } from '@/api/workshop-check-in'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OrderFactsBar } from './OrderHeader'

const mocks = vi.hoisted(() => ({ role: 'ADMIN' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as Parameters<typeof accessForRole>[0]) }))

registerGermanUiForTests()
beforeEach(() => {
  mocks.role = 'ADMIN'
})
afterEach(cleanup)

function renderBar(order: Partial<WorkshopOrder>, checkIn?: Record<string, unknown>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (checkIn) client.setQueryData(workshopCheckInKeys.record('o1'), checkIn)
  const full = { id: 'o1', status: 'IN_PROGRESS', ...order } as WorkshopOrder
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <OrderFactsBar order={full} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...view, client }
}

const SIGNED = {
  status: 'COMPLETED',
  completed_at: '2026-12-16T07:45:00.000Z',
  damage_markers_json: [{}, {}],
  key_count: 2,
  items_left: 'Kindersitz',
}

describe('OrderFactsBar', () => {
  it('shows only the facts the order has: in the workshop since, pickup promised, loaner car', () => {
    renderBar(
      {
        pickup_promised_at: '2026-12-16T15:30:00.000Z',
        loanerBooking: {
          id: 'lb1',
          status: 'HANDED_OVER',
          plannedFrom: '2026-12-15T08:00:00.000Z',
          plannedTo: '2026-12-16T17:00:00.000Z',
          loanerVehicleId: 'lv1',
          displayName: 'VW Polo',
          vehiclePlate: 'W-ERS 12',
        } as WorkshopOrder['loanerBooking'],
      },
      { status: 'COMPLETED', completed_at: '2026-12-16T07:45:00.000Z' },
    )
    expect(screen.getAllByRole('term').map((el) => el.textContent)).toEqual(['Im Haus seit', 'Abholung zugesagt', 'Ersatzwagen'])
    const loaner = screen.getByTestId('order-loaner-fact')
    expect(loaner).toHaveTextContent('VW Polo · W-ERS 12 · bis')
    expect(screen.getByRole('link', { name: /VW Polo · W-ERS 12 · bis/ })).toHaveAttribute('href', '/workshop/loaner-vehicles?vehicle=lv1')
    expect(screen.getByTestId('order-pickup-meta')).toHaveTextContent('Abholung zugesagt')
    expect(screen.getByTestId('order-in-house-since')).toHaveTextContent(/2026/)
  })

  it('shows the number of the old system on an imported order', () => {
    renderBar({ legacy_ids: [{ source_system: 'synthetic-import', external_id: 'OLD-W01' }] })
    expect(screen.getByTestId('order-legacy-number')).toHaveTextContent('Alte Auftragsnr.OLD-W01')
  })

  it('renders nothing without any fact, also while the check-in is not completed', () => {
    renderBar({}, { status: 'DRAFT', completed_at: null })
    expect(screen.queryByTestId('document-facts')).not.toBeInTheDocument()
  })

  it('omits the in-house fact for a draft check-in but keeps the other facts', () => {
    renderBar({ pickup_promised_at: '2026-12-16T15:30:00.000Z' }, { status: 'DRAFT', completed_at: null })
    expect(screen.getAllByRole('term').map((el) => el.textContent)).toEqual(['Abholung zugesagt'])
  })

  it.each([
    ['INTAKE', 'Im Haus seit'],
    ['IN_PROGRESS', 'Im Haus seit'],
    ['COMPLETED', 'Im Haus seit'],
    ['INVOICED', 'Im Haus seit'],
    ['CANCELLED', 'Annahme'],
  ])('links the signed protocol and sums up the check-in in status %s', (status, label) => {
    renderBar({ status: status as WorkshopOrder['status'] }, SIGNED)
    expect(screen.getByRole('term')).toHaveTextContent(label)
    expect(screen.getByRole('link', { name: 'Annahmeprotokoll' })).toHaveAttribute('href', '/workshop/orders/o1/check-in')
    expect(screen.getByTestId('order-check-in-summary')).toHaveTextContent('2 Schäden, 2 Schlüssel, Kindersitz')
  })

  it('counts one and none, leaves out empty belongings and shortens a long list', () => {
    renderBar({}, { ...SIGNED, damage_markers_json: [], key_count: 1, items_left: '  ' })
    expect(screen.getByTestId('order-check-in-summary')).toHaveTextContent(/^keine Schäden, 1 Schlüssel$/)
    cleanup()
    renderBar({}, { ...SIGNED, damage_markers_json: [{}], items_left: 'Kindersitz,\nLadekabel, Warnweste, zwei Paar Ski und eine Dachbox' })
    expect(screen.getByTestId('order-check-in-summary')).toHaveTextContent(
      /^1 Schaden, 2 Schlüssel, Kindersitz, Ladekabel, Warnweste, zwei P…$/,
    )
  })

  it('shows no link and sends no request without the check-in read permission', () => {
    mocks.role = 'TECH'
    const { client } = renderBar({ status: 'INVOICED' }, undefined)
    expect(screen.queryByTestId('document-facts')).not.toBeInTheDocument()
    expect(client.getQueryState(workshopCheckInKeys.record('o1'))?.fetchStatus ?? 'idle').toBe('idle')
    cleanup()
    renderBar({ status: 'INVOICED' }, SIGNED)
    expect(screen.queryByRole('link', { name: 'Annahmeprotokoll' })).not.toBeInTheDocument()
  })
})
