import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Invoice } from '@/api/types'
import { useWorkshopOrder } from '@/api/workshop'
import { InvoiceWorkshopOrderCard, isWorkshopDraft } from './InvoiceWorkshopOrderCard'

vi.mock('@/api/workshop', () => ({ useWorkshopOrder: vi.fn() }))

const draft = { id: 'inv-1', status: 'DRAFT', workshop_order_id: 'wo-1' } as Invoice

afterEach(cleanup)

describe('InvoiceWorkshopOrderCard', () => {
  it('links the order number and offers issuing in the order', () => {
    vi.mocked(useWorkshopOrder).mockReturnValue({ data: { order_number: 'WO-2026-0005' } } as never)
    render(<MemoryRouter><InvoiceWorkshopOrderCard invoice={draft} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'WO-2026-0005' })).toHaveAttribute('href', '/workshop/orders/wo-1')
    expect(screen.getByRole('link', { name: /Im Werkstattauftrag ausstellen/ })).toHaveAttribute('href', '/workshop/orders/wo-1')
  })

  it('falls back to a generic label while the order is unavailable', () => {
    vi.mocked(useWorkshopOrder).mockReturnValue({ data: undefined } as never)
    render(<MemoryRouter><InvoiceWorkshopOrderCard invoice={draft} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Werkstattauftrag' })).toBeInTheDocument()
  })

  it('applies only to workshop drafts', () => {
    expect(isWorkshopDraft(draft)).toBe(true)
    expect(isWorkshopDraft({ ...draft, status: 'FINALIZED' } as Invoice)).toBe(false)
    expect(isWorkshopDraft({ ...draft, workshop_order_id: null } as Invoice)).toBe(false)
  })
})
