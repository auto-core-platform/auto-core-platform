import type { ReceivableBucket } from './receivables-bucket.js';
import type { ReceivableFlagKind } from './receivables-flag.js';

export type ReceivablesFilter = {
  legalEntityId?: string;
  siteId?: string;
  customerId?: string;
  bucket?: ReceivableBucket;
  overdueOnly?: boolean;
  /** Only invoices with customer credit (paid beyond gross minus credit notes). */
  creditOnly?: boolean;
  minOutstanding?: string;
  dueFrom?: string;
  dueTo?: string;
  customerType?: 'PRIVATE' | 'COMPANY';
  /** Invoice number, customer name or outstanding amount. */
  search?: string;
  /** AUT-4209: only items marked as disputed or as instalments. */
  flag?: ReceivableFlagKind;
  /** AUT-1085: only with dunning enabled; otherwise dropped. */
  dunningLevel?: number;
  dunningBlocked?: boolean;
  /** AUT-4207: only customers with a resubmission day of today or earlier. */
  followUpDue?: boolean;
};

/**
 * Normalized filter input bound into the cursor (same filters, same cursor).
 * The reference day is part of it: buckets and "overdue" move at Vienna midnight, so an older cursor is rejected.
 */
export function receivablesFilterHashInput(
  filter: ReceivablesFilter,
  siteIds: readonly string[],
  today: string,
): Record<string, unknown> {
  return { ...filter, accessibleSites: [...siteIds].sort(), today };
}
