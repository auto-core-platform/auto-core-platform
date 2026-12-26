import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma, VehiclePurchaseStatus } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { splitLoan } from './vehicle-loan.split.js';

type Db = Prisma.TransactionClient | PrismaService;

export const VEHICLE_SALE_TRADE_IN_LOAN_AMOUNT_UNKNOWN =
  'VEHICLE_SALE_TRADE_IN_LOAN_AMOUNT_UNKNOWN';

function findLoan(db: Db, tenantId: string, purchaseId: string) {
  return db.vehiclePurchaseLoan.findFirst({
    where: { tenant_id: tenantId, vehicle_purchase_id: purchaseId },
    select: { amount: true },
  });
}

/**
 * AUT-4601: what a trade-in takes off the sale invoice, the seller's part after the bank. Null when
 * there is no trade-in or nothing is left for the seller. An unknown loan amount stops the invoice.
 */
export async function loadTradeInCredit(
  tx: Prisma.TransactionClient,
  tenantId: string,
  tradeIn: { id: string; purchase_price: Prisma.Decimal } | null,
): Promise<Prisma.Decimal | null> {
  if (!tradeIn) return null;
  const loan = await findLoan(tx, tenantId, tradeIn.id);
  const split = splitLoan(tradeIn.purchase_price, { loan });
  if (!split) return tradeIn.purchase_price;
  if (!split.bankAmount) {
    throw new UnprocessableEntityException({
      code: VEHICLE_SALE_TRADE_IN_LOAN_AMOUNT_UNKNOWN,
      message: 'The loan amount of the trade-in car is not known yet.',
    });
  }
  return split.customerShare.gt(0) ? split.customerShare : null;
}

/** The split of a trade-in as the sale page shows it; null without a loan. */
export async function loadTradeInLoanSplit(
  db: Db,
  tenantId: string,
  tradeIn: { id: string; purchase_price: Prisma.Decimal } | null,
) {
  if (!tradeIn) return null;
  const loan = await findLoan(db, tenantId, tradeIn.id);
  return splitLoan(tradeIn.purchase_price, { loan });
}

/**
 * True while the bank still holds the papers of a car bought or traded in with a loan. Read through the
 * car, across sites on purpose: the loan stays with the car when it moves away from the buying site.
 */
export async function hasMissingLoanPapers(
  db: Db,
  tenantId: string,
  vehicleId: string,
): Promise<boolean> {
  const vehicle = await db.vehicle.findFirst({
    where: { id: vehicleId, tenant_id: tenantId },
    select: {
      purchases: {
        where: {
          tenant_id: tenantId,
          status: VehiclePurchaseStatus.RECEIVED,
          OR: [
            { loan: { is: { papers_received_on: null } } },
            { loan: { is: null }, loan_open: true },
          ],
        },
        select: { id: true },
        take: 1,
      },
    },
  });
  return (vehicle?.purchases.length ?? 0) > 0;
}
