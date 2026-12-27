import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WalkInCompanyInvoice } from './WalkInCompanyInvoice'
import * as salesOrdersApi from '@/api/sales-orders'
import type { Customer, SalesOrder } from '@/api/types'
import { accessForRole } from '@/access/test-access'
import { deSales } from '@/test/de-sales'

vi.mock('@/api/sales-orders')
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ onChange }: { onChange: (customer: Customer) => void }) => (
    <button type="button" onClick={() => onChange({ id: 'cust-9' } as Customer)}>
      pick
    </button>
  ),
}))

const mutateAsync = vi.fn()
const order = (status: SalesOrder['status']) => ({ id: 'so-1', status, items: [] }) as unknown as SalesOrder

describe('WalkInCompanyInvoice', () => {
  beforeEach(() => {
    mutateAsync.mockReset().mockResolvedValue({ id: 'so-1' })
    vi.mocked(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({
      mutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof salesOrdersApi.useUpdateSalesOrder>)
  })
  afterEach(cleanup)

  it('WHEN a customer is picked THEN the stored order moves to that customer', async () => {
    render(<WalkInCompanyInvoice order={order('DRAFT')} />)

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.walkIn.companyInvoice }))
    fireEvent.click(screen.getByRole('button', { name: 'pick' }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'so-1', data: { customer_id: 'cust-9' } }))
  })

  it('offers nothing once the order is invoiced', () => {
    render(<WalkInCompanyInvoice order={order('INVOICED')} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
