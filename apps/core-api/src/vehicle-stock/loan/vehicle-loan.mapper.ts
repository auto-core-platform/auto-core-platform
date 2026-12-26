import {
  VehicleAcquisitionKind,
  VehiclePurchaseStatus,
  type Prisma,
} from '@prisma/client';
import type {
  VehicleLoanState,
  VehicleLoanViewDto,
} from './dto/vehicle-loan.dto.js';
import { payableAmount } from '../bills/vehicle-purchase-bill.helpers.js';
import { splitLoan, type LoanSplit } from './vehicle-loan.split.js';

export const LOAN_PURCHASE_INCLUDE = {
  // AUT-4605: an accepted supplier bill changes what there is to split.
  supplier_bill: { select: { decision: true, difference: true } },
  loan: {
    include: { amounts: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
  },
  payments: { where: { to_bank: true, cancelled_at: null } },
} satisfies Prisma.VehiclePurchaseInclude;

export type LoanPurchase = Prisma.VehiclePurchaseGetPayload<{
  include: typeof LOAN_PURCHASE_INCLUDE;
}>;

/** What the dealer owes for the car, the amount a loan is split from. */
export function owedForCar(purchase: LoanPurchase) {
  return payableAmount(purchase.purchase_price, purchase.supplier_bill);
}

export const isoDay = (date: Date | null | undefined): string | null =>
  date?.toISOString().slice(0, 10) ?? null;

/** Letter requested, amount known, paid, papers received. The later step wins. */
export function loanState(
  loan: { amount: unknown; papers_received_on: Date | null } | null,
  bankPaid: boolean,
): VehicleLoanState | null {
  if (!loan) return null;
  if (loan.papers_received_on) return 'PAPERS_RECEIVED';
  if (bankPaid) return 'PAID';
  return loan.amount ? 'AMOUNT_KNOWN' : 'LETTER_REQUESTED';
}

export function toSplitDto(split: LoanSplit | null) {
  return split
    ? {
        bank_amount: split.bankAmount?.toFixed(2) ?? null,
        customer_share: split.customerShare.toFixed(2),
        customer_owes: split.customerOwes.toFixed(2),
      }
    : null;
}

function toRecordDto(loan: NonNullable<LoanPurchase['loan']>) {
  return {
    bank: loan.bank,
    contract_number: loan.contract_number,
    amount: loan.amount?.toFixed(2) ?? null,
    valid_until: isoDay(loan.valid_until),
    letter_filename: loan.letter_filename,
    papers_received_on: isoDay(loan.papers_received_on),
    amounts: loan.amounts.map((entry) => ({
      amount: entry.amount.toFixed(2),
      valid_until: isoDay(entry.valid_until),
      recorded_at: entry.createdAt.toISOString(),
    })),
  };
}

export function toLoanView(purchase: LoanPurchase): VehicleLoanViewDto {
  const { loan } = purchase;
  const bankPayment = purchase.payments[0];
  return {
    record: loan ? toRecordDto(loan) : null,
    declared: purchase.loan_open
      ? {
          bank: purchase.loan_bank,
          amount: purchase.loan_amount?.toFixed(2) ?? null,
        }
      : null,
    split: toSplitDto(splitLoan(owedForCar(purchase), purchase)),
    state: loanState(loan, Boolean(bankPayment)),
    bank_paid_on: isoDay(bankPayment?.paid_at),
    cancelled: purchase.status === VehiclePurchaseStatus.CANCELLED,
  };
}

/**
 * Once a direct purchase is no longer a draft, its price needs `vehicle_stock.cost.read` (AUT-3578). The
 * two parts around the loan would give it away. A trade-in allowance stays visible.
 */
export function showsPurchasePrice(purchase: LoanPurchase): boolean {
  return (
    purchase.acquisition_kind === VehicleAcquisitionKind.DIRECT &&
    purchase.status !== VehiclePurchaseStatus.DRAFT
  );
}

export function withoutPriceParts(
  view: VehicleLoanViewDto,
): VehicleLoanViewDto {
  const { split } = view;
  return split
    ? {
        ...view,
        split: { ...split, customer_share: null, customer_owes: null },
      }
    : view;
}
