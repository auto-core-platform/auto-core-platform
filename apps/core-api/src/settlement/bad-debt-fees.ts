import { Prisma } from '@prisma/client';
import type { DunningNoticeSnapshot } from '../finance/dunning/notice/dunning-notice.snapshot.js';

const sum = (values: Array<string | Prisma.Decimal | null | undefined>) =>
  values.reduce<Prisma.Decimal>(
    (total, value) => total.plus(value ?? 0),
    new Prisma.Decimal(0),
  );

/** The fee of one letter that falls on this invoice: its own, plus the fee charged per letter (private customers). */
function feeOfNotice(
  snapshot: DunningNoticeSnapshot,
  invoiceId: string,
): Prisma.Decimal {
  const own = snapshot.positions.filter((p) => p.invoice_id === invoiceId);
  const perLetter = sum([snapshot.fee]).minus(
    sum(snapshot.positions.map(({ fee }) => fee)),
  );
  return sum(own.map(({ fee }) => fee)).plus(perLetter);
}

/**
 * AUT-4237: the dunning fees that can still be given up with a write-off: those of the sent, not cancelled
 * letters less what standing write-offs gave up already.
 */
export async function maxBadDebtFee(
  db: Pick<Prisma.TransactionClient, 'dunningNoticePosition'>,
  tenantId: string,
  invoice: {
    id: string;
    write_offs: ReadonlyArray<{ fee_amount?: Prisma.Decimal | null }>;
  },
): Promise<Prisma.Decimal> {
  const positions = await db.dunningNoticePosition.findMany({
    where: {
      tenant_id: tenantId,
      invoice_id: invoice.id,
      notice: {
        is: {
          tenant_id: tenantId,
          sent_at: { not: null },
          cancelled_at: null,
        },
      },
    },
    select: { notice: { select: { snapshot: true } } },
  });
  const charged = sum(
    positions.map(({ notice }) =>
      feeOfNotice(notice.snapshot as DunningNoticeSnapshot, invoice.id),
    ),
  );
  const givenUp = sum(invoice.write_offs.map(({ fee_amount }) => fee_amount));
  return Prisma.Decimal.max(0, charged.minus(givenUp));
}
