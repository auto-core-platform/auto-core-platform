import type { ReceivableBucket } from './receivables-bucket.js';

export type ReceivablesFilter = {
  legalEntityId?: string;
  siteId?: string;
  customerId?: string;
  bucket?: ReceivableBucket;
  overdueOnly?: boolean;
  minOutstanding?: string;
  dueFrom?: string;
  dueTo?: string;
  customerType?: 'PRIVATE' | 'COMPANY';
};

/** Normalized filter input bound into the cursor (same filters, same cursor). */
export function receivablesFilterHashInput(
  filter: ReceivablesFilter,
  siteIds: readonly string[],
): Record<string, unknown> {
  return { ...filter, accessibleSites: [...siteIds].sort() };
}
