import type { Prisma } from '@prisma/client';
import type { EstimateScope } from './workshop-estimate-scope.js';

export const PAYER_APPROVAL_FIELDS = {
  payer_approval_number: true,
  payer_approval_limit_cents: true,
  payer_approval_date: true,
  payer_approval_name: true,
  payer_approval_recorded_at: true,
} satisfies Prisma.WorkshopOrderSelect;

type PayerFields = Prisma.WorkshopOrderGetPayload<{
  select: typeof PAYER_APPROVAL_FIELDS;
}>;

/** The order's payer approval before a phone approval overwrote it, and when that one wrote it. */
export type PayerBefore = {
  number: string | null;
  limit_cents: number | null;
  date: string | null;
  name: string | null;
  recorded_at: string | null;
  replaced_at: string;
};

export function toPayerBefore(
  order: PayerFields,
  replacedAt: Date,
): PayerBefore {
  return {
    number: order.payer_approval_number,
    limit_cents: order.payer_approval_limit_cents,
    date: order.payer_approval_date?.toISOString() ?? null,
    name: order.payer_approval_name,
    recorded_at: order.payer_approval_recorded_at?.toISOString() ?? null,
    replaced_at: replacedAt.toISOString(),
  };
}

const toDate = (value: string | null) => (value ? new Date(value) : null);

/** Puts the earlier payer approval back, unless a payer approval was recorded again since. */
export async function restorePayerApprovalInTx(
  tx: Prisma.TransactionClient,
  scope: EstimateScope,
  orderId: string,
  before: PayerBefore,
): Promise<void> {
  await tx.workshopOrder.updateMany({
    where: {
      id: orderId,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      payer_approval_recorded_at: new Date(before.replaced_at),
    },
    data: {
      payer_approval_number: before.number,
      payer_approval_limit_cents: before.limit_cents,
      payer_approval_date: toDate(before.date),
      payer_approval_name: before.name,
      payer_approval_recorded_at: toDate(before.recorded_at),
    },
  });
}
