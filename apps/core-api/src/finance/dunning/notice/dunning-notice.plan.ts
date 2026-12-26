import { CustomerType, InvoiceStatus, Prisma } from '@prisma/client';
import { computeInvoiceBalance } from '../../receivables/invoice-balance.js';
import {
  isBlocked,
  type ProposalInvoiceRow,
  type ProposalPosition,
} from '../proposal/dunning-proposal.build.js';

export const DUNNING_DROP_REASONS = [
  'PAID',
  'BLOCKED',
  'PAYMENT_PENDING',
  'ALREADY_NOTICED',
  'LEVEL_CHANGED',
  'NOT_ELIGIBLE',
] as const;

export type DunningDropReason = (typeof DUNNING_DROP_REASONS)[number];

export type DroppedPosition = {
  invoiceId: string;
  invoiceNumber: string | null;
  reason: DunningDropReason;
};

export type NoticeEntry = {
  customerId: string;
  customerType: CustomerType;
  position: ProposalPosition;
};

/** A position of an earlier notice that is not cancelled. */
export type ExistingPosition = {
  invoice_id: string;
  level: number;
  holds_b2b_flat_fee: boolean;
};

export type RequestedRow = ProposalInvoiceRow & { status: InvoiceStatus };

/** Why a requested invoice is no longer proposed at all. */
export function ineligibleReason(
  row: RequestedRow | undefined,
  today: string,
): DunningDropReason {
  if (!row) return 'NOT_ELIGIBLE';
  if (row.status === InvoiceStatus.PAID) return 'PAID';
  const open =
    row.status === InvoiceStatus.ISSUED ||
    row.status === InvoiceStatus.FINALIZED;
  if (!open) return 'NOT_ELIGIBLE';
  const balance = computeInvoiceBalance(row);
  if (!balance.outstanding.gt(0)) return 'PAID';
  if (isBlocked(row, today)) return 'BLOCKED';
  return balance.pending.gt(0) ? 'PAYMENT_PENDING' : 'NOT_ELIGIBLE';
}

function dropReason(
  level: number,
  entry: NoticeEntry | undefined,
  earlier: readonly ExistingPosition[],
  ineligible: () => DunningDropReason,
): DunningDropReason | null {
  const noticed = earlier.some((p) => p.level >= level);
  if (!entry) {
    // An unsent or still running notice keeps the invoice out of the proposal (AUT-1083).
    const reason = ineligible();
    return noticed && reason === 'NOT_ELIGIBLE' ? 'ALREADY_NOTICED' : reason;
  }
  if (noticed) return 'ALREADY_NOTICED';
  return entry.position.level === level ? null : 'LEVEL_CHANGED';
}

function withoutTakenFee(
  entry: NoticeEntry,
  earlier: readonly ExistingPosition[],
): NoticeEntry {
  if (!earlier.some((p) => p.holds_b2b_flat_fee)) return entry;
  return {
    ...entry,
    position: { ...entry.position, fee: new Prisma.Decimal(0) },
  };
}

/**
 * Rechecks what the caller approved against what is eligible now: an invoice already on a notice at this level
 * or higher is not noticed twice, and the B2B flat fee is dropped when another notice already holds it.
 */
export function planNotices(input: {
  requested: ReadonlyArray<{ invoiceId: string; level: number }>;
  eligible: readonly NoticeEntry[];
  rows: ReadonlyMap<string, RequestedRow>;
  existing: readonly ExistingPosition[];
  today: string;
}): { entries: NoticeEntry[]; dropped: DroppedPosition[] } {
  const eligible = new Map(
    input.eligible.map((entry) => [entry.position.invoiceId, entry]),
  );
  const entries: NoticeEntry[] = [];
  const dropped: DroppedPosition[] = [];
  for (const { invoiceId, level } of input.requested) {
    const entry = eligible.get(invoiceId);
    const earlier = input.existing.filter((p) => p.invoice_id === invoiceId);
    const reason = dropReason(level, entry, earlier, () =>
      ineligibleReason(input.rows.get(invoiceId), input.today),
    );
    if (reason) {
      dropped.push({
        invoiceId,
        invoiceNumber: input.rows.get(invoiceId)?.invoice_number ?? null,
        reason,
      });
    } else if (entry) {
      entries.push(withoutTakenFee(entry, earlier));
    }
  }
  return { entries, dropped };
}
