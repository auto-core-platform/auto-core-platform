const NO_REVENUE = { from: '2026-01-01', to: '2026-01-01', total: '0.00', labor: '0.00', parts: '0.00', vehicles: '0.00', other: '0.00' }

export const financeDefaults: Readonly<Record<string, unknown>> = {
  // AUT-2952: the credit note list asks for open requests on every visit.
  '/api/credit-note-requests': { data: [], total: 0 },

  // The reversal status loads on every issued credit note.
  '/api/credit-notes/:id/reversal': { blockedCode: null, paidOutAmount: '0.00', earlierMonth: false },

  '/api/finance/dashboard-revenue': { siteCount: 1, current: NO_REVENUE, previous: NO_REVENUE },

  // The same hint as `overdue-flags` for one picked customer (order dialog, planner, sales order).
  '/api/finance/legacy-open-items/customers/:id/overdue-flag': { customer_id: '', has_overdue: false, as_of: null },

  // AUT-2981: the payment hint loads with every customer hit list of the intake: nobody is overdue.
  '/api/finance/legacy-open-items/overdue-flags': { customers: [] },

  '/api/finance/receivables/summary': {
    referenceDate: '2026-01-01', totalOutstanding: '0.00', totalOverdue: '0.00', invoiceCount: 0,
    nonEurInvoiceCount: 0, totalCustomerCredit: '0.00', creditInvoiceCount: 0, buckets: [],
  },
}
