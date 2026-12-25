/** Own file: the sales and purchase mutations invalidate these, and `counter-parts.ts` imports from purchasing. */
export const counterPartKeys = {
  all: ['counter-parts'] as const,
  demand: ['counter-parts', 'demand'] as const,
  pickups: ['counter-parts', 'pickups'] as const,
  status: (orderId: string) => ['counter-parts', 'orders', orderId] as const,
}
