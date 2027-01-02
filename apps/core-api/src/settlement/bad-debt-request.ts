import { Prisma } from '@prisma/client';
import { badDebtRequestMismatch } from './bad-debt.errors.js';
import type { RecordBadDebtDto } from './dto/bad-debt.dto.js';

/** The write-off already stored under a request id, on whichever invoice of the tenant. */
export function findBadDebtRequest(
  db: Pick<Prisma.TransactionClient, 'invoiceWriteOff'>,
  tenantId: string,
  requestId: string,
) {
  return db.invoiceWriteOff.findFirst({
    where: { id: requestId, tenant_id: tenantId },
    select: {
      invoice_id: true,
      reason: true,
      amount: true,
      uncollectible_on: true,
      fee_amount: true,
      evidence_size_bytes: true,
    },
  });
}

type Recorded = NonNullable<Awaited<ReturnType<typeof findBadDebtRequest>>>;

/** A resend records nothing further; with other values it must not look as if they had been stored. */
export function assertSameRequest(
  recorded: Recorded,
  invoiceId: string,
  dto: RecordBadDebtDto,
  evidenceSize: number,
): void {
  const same =
    recorded.invoice_id === invoiceId &&
    recorded.reason === dto.reason &&
    recorded.amount.equals(new Prisma.Decimal(dto.amount)) &&
    recorded.uncollectible_on?.toISOString().slice(0, 10) ===
      dto.uncollectibleOn &&
    new Prisma.Decimal(recorded.fee_amount ?? 0).equals(dto.feeAmount ?? 0) &&
    recorded.evidence_size_bytes === evidenceSize;
  if (!same) throw badDebtRequestMismatch();
}
