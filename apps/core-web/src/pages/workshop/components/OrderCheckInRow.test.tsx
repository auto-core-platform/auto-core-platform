import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { workshopCheckInKeys } from '@/api/workshop-check-in'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OrderCheckInRow } from './OrderCheckInRow'

const mocks = vi.hoisted(() => ({ role: 'ADMIN' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as Parameters<typeof accessForRole>[0]) }))

registerGermanUiForTests()
beforeEach(() => {
  mocks.role = 'ADMIN'
})
afterEach(cleanup)

const SIGNED = {
  status: 'COMPLETED',
  completed_at: '2026-12-16T07:45:00.000Z',
  damage_markers_json: [{}, {}],
  key_count: 2,
  items_left: 'Kindersitz',
}

function renderRow(status: string, checkIn?: Record<string, unknown>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (checkIn) client.setQueryData(workshopCheckInKeys.record('o1'), checkIn)
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <OrderCheckInRow order={{ id: 'o1', status: status as WorkshopOrder['status'] }} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}

describe('OrderCheckInRow (AUT-3917)', () => {
  it.each(['INTAKE', 'IN_PROGRESS', 'COMPLETED', 'INVOICED', 'CANCELLED'])(
    'links the signed protocol and sums up the check-in in status %s',
    (status) => {
      renderRow(status, SIGNED)
      expect(screen.getByRole('link', { name: 'Annahmeprotokoll' })).toHaveAttribute('href', '/workshop/orders/o1/check-in')
      expect(screen.getByTestId('order-check-in-row')).toHaveTextContent(/16\.12\.2026/)
      expect(screen.getByTestId('order-check-in-summary')).toHaveTextContent('2 Schäden, 2 Schlüssel, Kindersitz')
    },
  )

  it('counts one and none, leaves out empty belongings and shortens a long list', () => {
    renderRow('IN_PROGRESS', { ...SIGNED, damage_markers_json: [], key_count: 1, items_left: '  ' })
    expect(screen.getByTestId('order-check-in-summary')).toHaveTextContent(/^keine Schäden, 1 Schlüssel$/)
    cleanup()
    renderRow('IN_PROGRESS', { ...SIGNED, damage_markers_json: [{}], items_left: 'Kindersitz,\nLadekabel, Warnweste, zwei Paar Ski und eine Dachbox' })
    expect(screen.getByTestId('order-check-in-summary')).toHaveTextContent(
      /^1 Schaden, 2 Schlüssel, Kindersitz, Ladekabel, Warnweste, zwei P…$/,
    )
  })

  it('shows nothing for a draft check-in or a planned order', () => {
    renderRow('INTAKE', { ...SIGNED, status: 'DRAFT', completed_at: null })
    expect(screen.queryByTestId('order-check-in-row')).not.toBeInTheDocument()
    cleanup()
    renderRow('SCHEDULED', SIGNED)
    expect(screen.queryByTestId('order-check-in-row')).not.toBeInTheDocument()
  })

  it('shows no link and sends no request without the check-in read permission', () => {
    mocks.role = 'TECH'
    const client = renderRow('INVOICED')
    expect(client.getQueryState(workshopCheckInKeys.record('o1'))?.fetchStatus ?? 'idle').toBe('idle')
    cleanup()
    renderRow('INVOICED', SIGNED)
    expect(screen.queryByRole('link', { name: 'Annahmeprotokoll' })).not.toBeInTheDocument()
  })
})
