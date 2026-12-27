export const inventoryDefaults: Readonly<Record<string, unknown>> = {
  '/api/counter-parts/demand': [],
  '/api/counter-parts/orders/:id': {
    lines: [],
    cancellations: [],
    everythingThere: false,
    canEmail: false,
    phone: null,
    emailSentAt: null,
  },
  '/api/counter-parts/pickups': [],
  '/api/part-cancellations': [],
  '/api/part-cancellations/on-order': [],
  '/api/parts-requisitions/shortages': { data: [], meta: { total: 0, page: 1, pageSize: 1, pageCount: 1 } },
  // AUT-3546: the order page asks for the stock transfers of the order.
  '/api/stock-transfers': [],
}
