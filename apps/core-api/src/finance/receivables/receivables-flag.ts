import { DunningBlockReason } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { isBlockActive } from '../dunning/proposal/dunning-proposal.rules.js';

/**
 * AUT-4209: "disputed" and "instalments" on an open item are the invoice's dunning block with these reasons, so
 * a marked item is never dunned. The mark works with dunning switched off too.
 */
export const RECEIVABLE_FLAG_KINDS = [
  DunningBlockReason.COMPLAINT,
  DunningBlockReason.INSTALMENT_AGREEMENT,
] as const;

export type ReceivableFlagKind = (typeof RECEIVABLE_FLAG_KINDS)[number];

export type ReceivableFlag = {
  kind: ReceivableFlagKind;
  note: string | null;
  /** Last day the mark holds (YYYY-MM-DD). */
  until: string | null;
};

/** Active marks of the tenant by invoice id; marks past their end date are left out. */
export async function loadReceivableFlags(
  prisma: PrismaService,
  tenantId: string,
  today: string,
): Promise<Map<string, ReceivableFlag>> {
  const rows = await prisma.invoiceDunningState.findMany({
    where: {
      tenant_id: tenantId,
      blocked: true,
      block_reason: { in: [...RECEIVABLE_FLAG_KINDS] },
    },
  });
  return new Map(
    rows
      .filter((row) => isBlockActive(row.blocked, row.block_until, today))
      .map((row) => [
        row.invoice_id,
        {
          kind: row.block_reason as ReceivableFlagKind,
          note: row.block_note,
          until: row.block_until?.toISOString().slice(0, 10) ?? null,
        },
      ]),
  );
}

/** Narrows the balances to one kind of mark; untouched without the filter. */
export async function filterByFlag<T extends { id: string }>(
  prisma: PrismaService,
  tenantId: string,
  balances: T[],
  kind: ReceivableFlagKind | undefined,
  today: string,
): Promise<T[]> {
  if (!kind) return balances;
  const flags = await loadReceivableFlags(prisma, tenantId, today);
  return balances.filter((balance) => flags.get(balance.id)?.kind === kind);
}
