import { UnprocessableEntityException } from '@nestjs/common';
import { CashMovementState, CashTenderKind, Prisma } from '@prisma/client';

/** AUT-4490: how much cash is in a till and in the safe of a site. Neither can fall below 0.00. */

type Db = Prisma.TransactionClient;

/** Movements whose money has moved; a DRAFT or an abandoned dialog has not. */
export const BOOKED_STATES: CashMovementState[] = [
  CashMovementState.PENDING,
  CashMovementState.SIGNED,
  CashMovementState.UNSIGNED_TSE_FAILURE,
  CashMovementState.UNSIGNED_REPLAY_PENDING,
  CashMovementState.NOT_REQUIRED,
];

const ZERO = new Prisma.Decimal(0);

export function cashOf(
  tenders: { kind: CashTenderKind; amount: Prisma.Decimal }[],
): Prisma.Decimal {
  return tenders
    .filter((tender) => tender.kind === CashTenderKind.CASH)
    .reduce((sum, tender) => sum.plus(tender.amount), ZERO);
}

/** Opening cash of the open period (the last count) plus its cash movements. */
export async function expectedCash(
  db: Db,
  tenantId: string,
  registerId: string,
): Promise<Prisma.Decimal> {
  const [closing, open] = await Promise.all([
    db.cashClosing.findFirst({
      where: { tenant_id: tenantId, register_id: registerId },
      orderBy: { number: 'desc' },
      select: { counted_cash: true },
    }),
    db.cashMovementTender.aggregate({
      where: {
        tenant_id: tenantId,
        kind: CashTenderKind.CASH,
        movement: {
          register_id: registerId,
          closing_id: null,
          signing_state: { in: BOOKED_STATES },
        },
      },
      _sum: { amount: true },
    }),
  ]);
  return (closing?.counted_cash ?? ZERO).plus(open._sum.amount ?? ZERO);
}

export async function safeBalance(
  db: Db,
  tenantId: string,
  siteId: string,
): Promise<Prisma.Decimal> {
  const sum = await db.cashSafeEntry.aggregate({
    where: { tenant_id: tenantId, site_id: siteId },
    _sum: { amount: true },
  });
  return sum._sum.amount ?? ZERO;
}

function below(code: string, message: string) {
  return new UnprocessableEntityException({ code, message });
}

/**
 * Refuses a movement of `delta` that would leave less than 0.00 in the till. Call it inside the
 * transaction, while the movement is still a DRAFT and therefore not yet counted.
 */
export async function assertTillCovers(
  db: Db,
  tenantId: string,
  registerId: string,
  delta: Prisma.Decimal,
): Promise<void> {
  if (delta.gte(0)) return;
  if ((await expectedCash(db, tenantId, registerId)).plus(delta).lt(0)) {
    throw below('CASH_BELOW_ZERO', 'There is not enough cash in the till.');
  }
}

export async function assertSafeCovers(
  db: Db,
  tenantId: string,
  siteId: string,
  delta: Prisma.Decimal,
): Promise<void> {
  if (delta.gte(0)) return;
  if ((await safeBalance(db, tenantId, siteId)).plus(delta).lt(0)) {
    throw below(
      'CASH_SAFE_BELOW_ZERO',
      'There is not enough cash in the safe.',
    );
  }
}
