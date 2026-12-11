export const tyreMeasurementKeys = {
  all: ['tyre-measurements'] as const,
  list: (parent: { kind: 'order' | 'check-in'; id: string }, siteId: string | null = null) =>
    [...tyreMeasurementKeys.all, 'list', parent.kind, parent.id, siteId] as const,
  orderMedia: (orderId: string, siteId: string | null = null) =>
    [...tyreMeasurementKeys.all, 'orderMedia', orderId, siteId] as const,
  setMedia: (tyreSetId: string, siteId: string | null = null) =>
    [...tyreMeasurementKeys.all, 'setMedia', tyreSetId, siteId] as const,
}
