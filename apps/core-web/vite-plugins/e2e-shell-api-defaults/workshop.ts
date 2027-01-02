export const workshopDefaults: Readonly<Record<string, unknown>> = {
  // AUT-4738: an open amount and no payment way, so "Abrechnen und kassieren" is not offered.
  '/api/invoices/workshop-orders/:id/checkout': {
    siteId: '',
    recipientName: '',
    recipientEmail: null,
    gross: '1.00',
    downPayments: '0.00',
    amountToPay: '1.00',
    paymentWay: null,
    registers: [],
    blockers: [],
    invoice: null,
    createsDrafts: false,
    openDrafts: [],
  },
  // AUT-3975: the KPI report page and the labor settings ask whether per-person evaluation is on.
  '/api/reports/workshop-kpi-person-report': {
    enabled: true, basis: 'WORKS_AGREEMENT', enabled_at: null, enabled_by_name: null, countries: ['AT'],
  },

  // AUT-3999: the dashboard card for overdue loaners.
  '/api/workshop/loaner-bookings/overdue': { data: [] },

  // AUT-3993: the finance settings ask for the loaner cost settings; nothing is maintained.
  '/api/workshop/loaner-charge-settings': {
    fuelPriceCentsPerLiter: null, fuelFlatFeeCents: null, nonTaxableRevenueGroupId: null,
    taxTypes: {
      FUEL: 'STANDARD', EXTRA_KM: 'STANDARD', CLEANING: 'STANDARD', TOLL: 'STANDARD',
      FINE: 'NON_TAXABLE', FINE_HANDLING: 'STANDARD', DAMAGE: 'NON_TAXABLE',
    },
  },

  // The order page asks for the invoice surcharge (AUT-4048).
  '/api/workshop/orders/:id/billing-preview': { shop_supplies: null },

  // AUT-4907: a released order asks whether a payer is above the credit limit; nobody is.
  '/api/workshop/orders/:id/credit-limit': { payers: [] },

  // AUT-4038: the order page lists the files of the order; there are none.
  '/api/workshop/orders/:id/documents': { documents: [], photos: [] },

  // AUT-4962: the line "Verlauf" of the order page names the newest change; there is none.
  '/api/workshop/orders/:id/history': { data: [] },

  // AUT-4058: the order page asks for successors of its parts; no number is superseded.
  '/api/workshop/orders/:id/part-successors': { data: [] },

  // AUT-3297: the order page asks what is on the way; nothing is on order.
  '/api/workshop/orders/:id/part-supply': { lines: [] },

  // AUT-4030: no pencil beside customer and vehicle; specs about changing them mock their own.
  '/api/workshop/orders/:id/party-change': { available: false, block: null, vehicleBlocked: false },

  // AUT-4909: the order page asks for the repair order; none is asked for or signed.
  '/api/workshop/orders/:id/repair-orders': {
    requirement: 'OFF', isInternal: false, needed: false, signed: false, approvedEstimate: false, waiver: null,
    documents: [], unsignedTaskIds: [], draft: null,
  },

  // The checkout bar of a work order loads the VAT rates of the order (AUT-4343); specs about VAT mock their own.
  '/api/workshop/orders/:id/vat-rates': { PART: '20.00', LABOR: '20.00', FEE: '20.00' },

  // AUT-4583: the order page checks its warranty claims; a claim asks for its brand fields. No brand is set up.
  '/api/workshop/orders/:id/warranty-claims/:id/fields': {
    fields: [], values: [], missing: [], warnings: [], brandId: null, answerFile: false,
  },
  '/api/workshop/orders/:id/warranty-readiness': { data: [] },
  '/api/workshop/warranty-settings': { data: [] },
}
