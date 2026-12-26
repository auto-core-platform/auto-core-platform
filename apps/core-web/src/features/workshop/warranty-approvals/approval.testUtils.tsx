import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'

import type { WarrantyApproval, WorkshopOrder } from '@/api/types'

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

export function approvalFixture(overrides: Partial<WarrantyApproval> = {}): WarrantyApproval {
  return {
    id: 'request-1',
    workshopOrderId: 'order-1',
    type: 'KULANZ',
    status: 'APPROVED_IN_PART',
    reason: 'Getriebe schaltet nicht',
    plannedLines: [
      { lineItemId: 'line-1', taskId: 'task-1', type: 'PART', itemNo: 'P1', description: 'Getriebe', netAmount: '2000.00' },
    ],
    plannedAmountNet: '3000.00',
    askedOn: '2026-10-01',
    approvalNumber: '4711',
    validUntil: '2026-10-31',
    partsSharePct: '70.00',
    laborSharePct: '50.00',
    maxAmountNet: '3000.00',
    previousRequestId: null,
    claimId: null,
    superseded: false,
    coveredLineIds: ['line-1'],
    hints: [],
    proposal: {
      workNet: '3000.00',
      manufacturerNet: '1900.00',
      manufacturerPartsNet: '1400.00',
      manufacturerLaborNet: '500.00',
      restNet: '1100.00',
      overMaximumNet: '0.00',
    },
    ...overrides,
  }
}

export const orderFixture = {
  id: 'order-1',
  status: 'INTAKE',
  tasks: [
    {
      id: 'task-1',
      title: 'Getriebe',
      status: 'NOT_STARTED',
      // As the order detail API sends it: `line_items` holds the database rows, `lineItems` what the web reads.
      line_items: [{ id: 'line-1', type: 'PART', item_no: 'P1', description: 'Getriebe', quantity: '1', unit_price: '2000' }],
      lineItems: [
        { id: 'line-1', type: 'PART', itemNo: 'P1', description: 'Getriebe', qty: 1, unitPrice: 2000, lineDiscountPercent: 10 },
        { id: 'line-2', type: 'PART', itemNo: 'P2', description: 'Dichtung', qty: 1, unitPrice: 50, partExecutionStatus: 'CANCELLED' },
      ],
    },
  ],
} as unknown as WorkshopOrder

export function renderWithApp(ui: ReactElement, path = '/workshop/orders/order-1/garantie-kulanz') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}
