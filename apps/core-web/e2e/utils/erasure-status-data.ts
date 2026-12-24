/** Answer of `GET /api/customers/:id/erasure-status`: nothing open, no request recorded. */
export function erasureStatus(customerId: string, overrides: Record<string, unknown> = {}) {
  return {
    customerId,
    state: 'ELIGIBLE',
    erased: false,
    erasureRequestedAt: null,
    erasureResponseDueAt: null,
    erasureResponseCompletedAt: null,
    blockers: { blocked: false, totalCount: 0, totalAmount: '0.00', totalCredit: '0.00', currency: 'EUR', items: [], countsByCategory: {} },
    tasks: [],
    ...overrides,
  }
}
