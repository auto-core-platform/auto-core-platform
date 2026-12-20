import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { Invoice } from '@/api/types'
import { useWorkshopOrder } from '@/api/workshop'
import { isWorkshopDraft } from '@/features/actions/invoice-actions'
import { InvoiceWorkshopOrderCard } from './InvoiceWorkshopOrderCard'

vi.mock('@/api/workshop', () => ({ useWorkshopOrder: vi.fn() }))
let role: 'SALES' | 'TECH' = 'SALES'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))

let mockOtherSite = false
vi.mock('./use-invoice-site', () => ({ useInvoiceSite: () => ({ isOtherSite: mockOtherSite }) }))

const draft = { id: 'inv-1', status: 'DRAFT', workshop_order_id: 'wo-1' } as Invoice

function renderCard() {
  render(
    <MemoryRouter initialEntries={['/sales/invoices/inv-1']}>
      <Routes>
        <Route path="/sales/invoices/:id" element={<InvoiceWorkshopOrderCard invoice={draft} />} />
        <Route path="/workshop/orders/:id" element={<div>Order page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  role = 'SALES'
  mockOtherSite = false
})

describe('InvoiceWorkshopOrderCard', () => {
  it('shows the order number and opens the order from the primary action', () => {
    vi.mocked(useWorkshopOrder).mockReturnValue({ data: { order_number: 'WO-2026-0005' } } as never)
    renderCard()
    expect(screen.getByText('WO-2026-0005')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Im Werkstattauftrag ausstellen' }))
    expect(screen.getByText('Order page')).toBeInTheDocument()
  })

  it('shows only the label while the order is unavailable', () => {
    vi.mocked(useWorkshopOrder).mockReturnValue({ data: undefined } as never)
    renderCard()
    expect(screen.getAllByText('Werkstattauftrag')).toHaveLength(1)
  })

  it('hides the action for roles without workshop order access', () => {
    role = 'TECH'
    vi.mocked(useWorkshopOrder).mockReturnValue({ data: undefined } as never)
    renderCard()
    expect(screen.queryByRole('button', { name: 'Im Werkstattauftrag ausstellen' })).toBeNull()
  })

  it('AUT-2848: at another site it reads no order and shows the number from the invoice', () => {
    mockOtherSite = true
    vi.mocked(useWorkshopOrder).mockClear()
    vi.mocked(useWorkshopOrder).mockReturnValue({ data: undefined } as never)
    render(
      <MemoryRouter>
        <InvoiceWorkshopOrderCard invoice={{ ...draft, workshop_order: { order_number: 'WO-GRAZ-1' } } as Invoice} />
      </MemoryRouter>,
    )
    expect(screen.getByText('WO-GRAZ-1')).toBeInTheDocument()
    expect(useWorkshopOrder).toHaveBeenCalledWith('')
  })

  it('applies only to workshop drafts', () => {
    expect(isWorkshopDraft(draft)).toBe(true)
    expect(isWorkshopDraft({ ...draft, status: 'FINALIZED' } as Invoice)).toBe(false)
    expect(isWorkshopDraft({ ...draft, workshop_order_id: null } as Invoice)).toBe(false)
  })
})
