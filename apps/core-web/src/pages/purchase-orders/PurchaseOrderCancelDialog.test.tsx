import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { PurchaseOrder } from '@/api/types'
import { PurchaseOrderCancelDialog } from './PurchaseOrderCancelDialog'

vi.mock('@/api/purchase-orders', () => ({ useCancelPurchaseOrder: () => ({ mutateAsync: vi.fn(), isPending: false }) }))

describe('cancelling a whole sent order (AUT-4593)', () => {
  it('says that the supplier is not informed', () => {
    const po = { id: 'po-1', order_number: 'PO-2026-0001', status: 'SENT', items: [] } as unknown as PurchaseOrder
    render(<PurchaseOrderCancelDialog open onOpenChange={() => undefined} po={po} />)
    expect(screen.getByText(/noSupplierMessage|Der Lieferant wird nicht informiert/)).toBeInTheDocument()
  })
})
