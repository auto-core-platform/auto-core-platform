export const salesDefaults: Readonly<Record<string, unknown>> = {
  // AUT-3297: the sales order page asks what is on the way; nothing is on order.
  '/api/sales-orders/:id/part-supply': { lines: [] },
}
