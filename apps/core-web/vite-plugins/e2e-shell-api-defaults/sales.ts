export const salesDefaults: Readonly<Record<string, unknown>> = {
  // AUT-3297: the sales order page asks what is on the way; nothing is on order.
  '/api/sales-orders/:id/part-supply': { lines: [] },
  // AUT-4731: what "Kassieren" would take; no payment way, so it is not offered.
  '/api/sales-orders/:id/checkout': {
    recipientName: '',
    recipientEmail: null,
    gross: '0.00',
    downPayments: '0.00',
    amountToPay: '0.00',
    paymentWay: null,
    registers: [],
    blocker: null,
    invoice: null,
  },
}
