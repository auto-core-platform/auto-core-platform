import type { Prisma } from '@prisma/client';

/**
 * AUT-4239: without the voluntary early start, work on a remote order begins only after the withdrawal period.
 * Null when nothing holds the order back.
 */
export async function earliestWorkStart(
  client: Pick<Prisma.TransactionClient, 'workshopDistanceContract'>,
  input: { tenantId: string; siteId: string; orderId: string; now: Date },
): Promise<Date | null> {
  const latest = await client.workshopDistanceContract.findFirst({
    where: {
      tenant_id: input.tenantId,
      workshop_order_id: input.orderId,
      workshop_order: { site_id: input.siteId },
      // A decision staff revoked (AUT-3892) is no order any more.
      approval: { revoked_at: null },
      early_start_requested: false,
      withdrawn_at: null,
      withdrawal_ends_at: { gt: input.now },
    },
    orderBy: { withdrawal_ends_at: 'desc' },
    select: { withdrawal_ends_at: true },
  });
  return latest?.withdrawal_ends_at ?? null;
}
