import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { createVehicleStockDetailActions } from '@/features/actions/vehicle-stock-actions'
import { i18n } from '@/lib/i18n'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { OpenSaleDrafts } from './open-sale-drafts'
import { StockUnavailableHint } from './StockDetailActions'

const role = vi.hoisted(() => ({ value: 'ADMIN' as 'ADMIN' | 'TECH' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(role.value) }
})

const draft = { id: 'sale-1', sale_number: 'VS-2026-0007', status: 'DRAFT', customer: { first_name: 'Max', last_name: 'Mustermann' } }
const vehicle = (patch: Partial<VehicleStockDetail> = {}) =>
  ({ id: 'vehicle-1', stock_status: 'IN_STOCK', sales: [draft], ...patch }) as VehicleStockDetail

const renderPanel = (record: VehicleStockDetail) =>
  render(
    <MemoryRouter>
      <OpenSaleDrafts vehicle={record} />
    </MemoryRouter>,
  )

const linkName = 'Verkaufsentwurf VS-2026-0007 für Max Mustermann'

afterEach(() => {
  cleanup()
  role.value = 'ADMIN'
})

describe('OpenSaleDrafts (AUT-3581)', () => {
  it('still says why stock prep is disabled when a draft keeps "sell" enabled', () => {
    const detailActions = createVehicleStockDetailActions(i18n.getFixedT('de', 'vehicleStock'))
    render(<StockUnavailableHint vehicle={vehicle({ stock_status: 'IN_PREP' })} detailActions={detailActions} />)

    expect(screen.getByText(deVehicleStock.stockDetail.unavailableReason)).toBeInTheDocument()
  })

  it('links the open draft with its buyer and offers another draft', () => {
    renderPanel(vehicle())

    expect(screen.getByRole('link', { name: linkName })).toHaveAttribute('href', '/vehicle-stock/sales/sale-1')
    expect(screen.getByRole('link', { name: deVehicleStock.stockDetail.saleDraft.another })).toHaveAttribute(
      'href',
      '/vehicle-stock/sales/new?vehicleId=vehicle-1',
    )
  })

  it('shows nothing without an open draft', () => {
    renderPanel(vehicle({ sales: [{ ...draft, status: 'CANCELLED' }] }))

    expect(screen.queryByTestId('stock-open-sale-drafts')).not.toBeInTheDocument()
  })

  it('names the draft without a link to a role that may not read sales', () => {
    role.value = 'TECH'
    renderPanel(vehicle())

    expect(screen.getByText(linkName)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it.each([
    [[draft], 'RESERVED', '/vehicle-stock/sales/sale-1'],
    [[draft], 'IN_PREP', '/vehicle-stock/sales/sale-1'],
    [[], 'IN_STOCK', '/vehicle-stock/sales/new?vehicleId=vehicle-1'],
  ])('"sell" opens the existing draft first (%#)', (sales, stock_status, target) => {
    const { sell } = createVehicleStockDetailActions(i18n.getFixedT('de', 'vehicleStock'))
    const record = vehicle({ sales, stock_status })
    const navigate = vi.fn()

    expect(sell.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(sell.isEnabled(record)).toBe(true)
    void sell.run(record, { navigate, startPrep: vi.fn() })

    expect(navigate).toHaveBeenCalledWith(target)
  })
})
