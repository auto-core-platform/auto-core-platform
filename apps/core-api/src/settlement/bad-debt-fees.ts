import { Prisma } from '@prisma/client';
import type { DunningNoticeSnapshot } from '../finance/dunning/notice/dunning-notice.snapshot.js';

const sum = (values: Array<string | Prisma.Decimal | null | undefined>) =>
  values.reduce<Prisma.Decimal>(
    (total, value) => total.plus(value ?? 0),
    new Prisma.Decimal(0),
  );

type GivenUp = { invoice_id: string; fee_amount: Prisma.Decimal | null };

const ownFee = (snapshot: DunningNoticeSnapshot, invoiceId: string) =>
  sum(
    snapshot.positions
      .filter((p) => p.invoice_id === invoiceId)
      .map(({ fee }) => fee),
  );

/** What other invoices gave up beyond their own fees: taken from fees charged once per letter. */
function takenByOthers(
  letters: DunningNoticeSnapshot[],
  givenUp: readonly GivenUp[],
): Map<string, Prisma.Decimal> {
  const ids = new Set(givenUp.map((row) => row.invoice_id));
  return new Map(
    [...ids].map((id) => {
      const rows = givenUp.filter((row) => row.invoice_id === id);
      const own = sum(letters.map((letter) => ownFee(letter, id)));
      return [id, sum(rows.map((row) => row.fee_amount)).minus(own)];
    }),
  );
}

/**
 * The fees of the letters that fall on this invoice: its own, plus what is left of the fee charged once per
 * letter (private customers). Each given-up amount counts against one letter only.
 */
function chargedFees(
  letters: DunningNoticeSnapshot[],
  givenUp: readonly GivenUp[],
  invoiceId: string,
): Prisma.Decimal {
  const spare = takenByOthers(letters, givenUp);
  // Letters with the fewest invoices first: they have the fewest places to take a given-up amount from.
  const ordered = [...letters].sort(
    (a, b) => a.positions.length - b.positions.length,
  );
  return sum(
    ordered.map((letter) => {
      let perLetter = sum([letter.fee]).minus(
        sum(letter.positions.map(({ fee }) => fee)),
      );
      for (const { invoice_id: id } of letter.positions) {
        const left = spare.get(id);
        if (!left) continue;
        const take = Prisma.Decimal.max(0, Prisma.Decimal.min(perLetter, left));
        perLetter = perLetter.minus(take);
        spare.set(id, left.minus(take));
      }
      return ownFee(letter, invoiceId).plus(Prisma.Decimal.max(0, perLetter));
    }),
  );
}

/**
 * AUT-4237: the dunning fees that can still be given up with a write-off: those of the sent, not cancelled
 * letters less what standing write-offs gave up already.
 */
export async function maxBadDebtFee(
  db: Pick<
    Prisma.TransactionClient,
    'dunningNoticePosition' | 'invoiceWriteOff'
  >,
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
  const letters = positions.map(
    ({ notice }) => notice.snapshot as DunningNoticeSnapshot,
  );
  const others = new Set(
    letters.flatMap((letter) => letter.positions.map((p) => p.invoice_id)),
  );
  others.delete(invoice.id);
  const givenByOthers = others.size
    ? await db.invoiceWriteOff.findMany({
        where: {
          tenant_id: tenantId,
          invoice_id: { in: [...others] },
          reversed_on: null,
          fee_amount: { not: null },
        },
        select: { invoice_id: true, fee_amount: true },
      })
    : [];
  const charged = chargedFees(letters, givenByOthers, invoice.id);
  const givenUp = sum(invoice.write_offs.map(({ fee_amount }) => fee_amount));
  return Prisma.Decimal.max(0, charged.minus(givenUp));
}
