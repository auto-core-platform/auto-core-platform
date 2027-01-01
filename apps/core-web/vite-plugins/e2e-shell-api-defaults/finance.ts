const NO_REVENUE = { from: '2026-01-01', to: '2026-01-01', total: '0.00', labor: '0.00', parts: '0.00', vehicles: '0.00', other: '0.00' }

export const financeDefaults: Readonly<Record<string, unknown>> = {
  // AUT-2952: the credit note list asks for open requests on every visit.
  '/api/credit-note-requests': { data: [], total: 0 },

  // The reversal status loads on every issued credit note.
  '/api/credit-notes/:id/reversal': { blockedCode: null, paidOutAmount: '0.00', earlierMonth: false },

  // AUT-3338: order, vehicle sale and invoice draft pages list their down payments.
  '/api/down-payments': { items: [] },

  // AUT-4901: every dialog that books on a day asks which days are closed: none.
  '/api/finance/booking-lock': { lockDay: null, lockedUntil: null, closingUntil: null },

  '/api/finance/dashboard-revenue': { siteCount: 1, current: NO_REVENUE, previous: NO_REVENUE },

  // The same hint as `overdue-flags` for one picked customer (order dialog, planner, sales order).
  '/api/finance/legacy-open-items/customers/:id/overdue-flag': { customer_id: '', has_overdue: false, as_of: null },

  // AUT-2981: the payment hint loads with every customer hit list of the intake: nobody is overdue.
  '/api/finance/legacy-open-items/overdue-flags': { customers: [] },

  // AUT-2925: open items list customer credit without an invoice; there is none.
  '/api/finance/receivables/advances': { items: [] },

  '/api/finance/receivables/summary': {
    referenceDate: '2026-01-01', totalOutstanding: '0.00', totalOverdue: '0.00', invoiceCount: 0,
    nonEurInvoiceCount: 0, totalCustomerCredit: '0.00', creditInvoiceCount: 0, buckets: [],
  },

  // AUT-3911: the intake dialog, opened from many pages, asks whether invoicing is split: it is not.
  // Whole record: the finance settings page reads this default too and breaks on a partial one.
  '/api/finance/settings': {
    id: 1, fiscal_year_start_month: 1, legal_entity_id: null, lock_date: null,
    invoice_prefix: 'INV-', next_invoice_number: 1000, split_invoicing_enabled: false,
  },

  // AUT-2925: an open invoice offers the customer's credit without an invoice; there is none.
  '/api/invoices/:id/customer-advances': { items: [] },

  // AUT-3332: an issued invoice asks for its delivery history; it was not sent yet.
  '/api/invoices/:id/deliveries': { deliveries: [], draft: null },

  // AUT-4292: an invoice draft asks for its e-invoice facts; nobody uses e-invoicing.
  '/api/invoices/:id/e-invoice-recipient': {
    relevant: false, customer_type: null,
    overrides: { e_invoice_profile: null, electronic_address: null, electronic_address_scheme: null, buyer_reference: null, purchase_order_reference: null },
    defaults: { e_invoice_profile: null, electronic_address: null, electronic_address_scheme: null, buyer_reference: null, purchase_order_reference: null },
  },

  // AUT-4292: the finance settings ask for the seller facts; the company is not entitled.
  '/api/legal-entities/:id/e-invoicing': {
    entitled: false, enabled: false, profile_codes: [], seller_contact_name: null, electronic_address: null,
    electronic_address_scheme: null, payment_means_code: null, missing_fields: [], missing_gates: [],
  },

  // AUT-4579: every order detail asks for its order files; the supplier orders by e-mail.
  '/api/purchase-orders/:id/order-files': {
    perFile: false, orderType: null, orderTypes: [], backOrderAllowed: true, asksBackOrder: false, missingBrands: [], notAtSupplier: false, files: [],
  },
}
