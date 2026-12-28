import {
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CostBearer, Prisma, WorkshopLineItemType } from '@prisma/client';
import type { SubmittedLineItem } from './workshop-task-line-items.helpers.js';

/**
 * AUT-4378: a deduction is a free-text FEE line with a negative price, a required reason and a revenue account
 * (revenue group). Labor, parts and standard fees never go below zero.
 */
export const DEDUCTION_REASON_REQUIRED = 'WORKSHOP_DEDUCTION_REASON_REQUIRED';
export const DEDUCTION_ACCOUNT_REQUIRED = 'WORKSHOP_DEDUCTION_ACCOUNT_REQUIRED';
export const DEDUCTION_LINE_INVALID = 'WORKSHOP_DEDUCTION_LINE_INVALID';
export const INVOICE_BELOW_ZERO = 'WORKSHOP_INVOICE_BELOW_ZERO';

/** The columns a deduction writes next to the usual line values. */
export type DeductionColumns = {
  deduction_reason?: string;
  revenue_group_name?: string;
};

export type DeductionLineItem = SubmittedLineItem & {
  deduction?: DeductionColumns;
};

type StoredDeductionLine = {
  id: string;
  type: WorkshopLineItemType;
  deduction_reason: string | null;
};

type Account = { id: number; name: string; tax_rate: Prisma.Decimal };

type PriceFields = { unitPrice: number; grossUnitPrice?: number | null };

/** True when the submitted price is below zero; a gross price wins over the net one. */
export function hasNegativePrice(item: PriceFields): boolean {
  return (item.grossUnitPrice ?? item.unitPrice) < 0 || item.unitPrice < 0;
}

function refuse(message: string, code: string): never {
  throw new BadRequestException({ code, message });
}

/** A negative price is only allowed on a new free FEE line or on a stored deduction. */
function assertDeductionShape(
  item: SubmittedLineItem,
  stored: StoredDeductionLine | undefined,
): void {
  const isStoredOther = !!stored && stored.deduction_reason === null;
  const type = stored?.type ?? item.type;
  if (
    isStoredOther ||
    type !== WorkshopLineItemType.FEE ||
    !hasNegativePrice(item) ||
    !!item.lineDiscountPercent ||
    !!item.lineDiscountAmount
  ) {
    refuse(
      'Only a free-text deduction line may be negative, without a discount.',
      DEDUCTION_LINE_INVALID,
    );
  }
}

/** A new deduction names its reason and account; a stored one keeps what is not sent. */
function assertReasonAndAccount(
  item: SubmittedLineItem,
  stored: StoredDeductionLine | undefined,
): void {
  if (
    (!stored && !item.deductionReason?.trim()) ||
    item.deductionReason?.trim() === ''
  ) {
    refuse('A deduction needs a reason.', DEDUCTION_REASON_REQUIRED);
  }
  if (!stored && item.revenueGroupId == null) {
    refuse('A deduction needs a revenue account.', DEDUCTION_ACCOUNT_REQUIRED);
  }
}

async function loadAccounts(
  tx: Prisma.TransactionClient,
  tenantId: string,
  ids: number[],
): Promise<Map<number, Account>> {
  if (ids.length === 0) return new Map();
  const accounts = await tx.revenueGroup.findMany({
    where: { tenant_id: tenantId, id: { in: ids }, is_active: true },
    select: { id: true, name: true, tax_rate: true },
  });
  if (accounts.length !== new Set(ids).size) {
    refuse('The revenue account is not available.', DEDUCTION_ACCOUNT_REQUIRED);
  }
  return new Map(accounts.map((account) => [account.id, account]));
}

/** The line as written: the customer's, with the reason, account name and (new lines) the account's VAT rate. */
function asDeduction(
  item: SubmittedLineItem,
  account: Account | undefined,
): DeductionLineItem {
  const reason = item.deductionReason?.trim();
  const isNew = !item.id;
  return {
    ...item,
    costBearer: CostBearer.CUSTOMER,
    customerSharePct: null,
    ...(isNew && account && item.taxRate === undefined
      ? { taxRate: Number(account.tax_rate) }
      : {}),
    deduction: {
      ...(reason ? { deduction_reason: reason } : {}),
      ...(account ? { revenue_group_name: account.name } : {}),
    },
  };
}

/** Checks every negative or stored deduction line of a save and returns the lines as they are to be written. */
export async function applyDeductionLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  existingItems: StoredDeductionLine[],
  items: SubmittedLineItem[],
): Promise<DeductionLineItem[]> {
  const storedById = new Map(existingItems.map((line) => [line.id, line]));
  const storedFor = (item: SubmittedLineItem) =>
    item.id ? storedById.get(item.id) : undefined;
  const isDeduction = (item: SubmittedLineItem) =>
    hasNegativePrice(item) || !!storedFor(item)?.deduction_reason;

  const deductions = items.filter(isDeduction);
  for (const item of deductions) {
    assertDeductionShape(item, storedFor(item));
    assertReasonAndAccount(item, storedFor(item));
  }
  const accounts = await loadAccounts(
    tx,
    tenantId,
    deductions.flatMap((item) => item.revenueGroupId ?? []),
  );
  return items.map((item) =>
    isDeduction(item)
      ? asDeduction(
          item,
          item.revenueGroupId == null
            ? undefined
            : accounts.get(item.revenueGroupId),
        )
      : item,
  );
}

/** A workshop invoice total may not be below 0.00. */
export function assertWorkshopInvoiceNotBelowZero(
  totalGross: Prisma.Decimal.Value,
): void {
  if (new Prisma.Decimal(totalGross).lessThan(0)) {
    throw new UnprocessableEntityException({
      code: INVOICE_BELOW_ZERO,
      message:
        'The deductions are higher than the rest of the invoice. The invoice total must not be below 0.00.',
    });
  }
}

/** The response fields of a stored deduction line. */
export function deductionResponseFields(line: {
  deduction_reason?: string | null;
  revenue_group_name?: string | null;
}) {
  if (!line.deduction_reason) return {};
  return {
    deductionReason: line.deduction_reason,
    ...(line.revenue_group_name
      ? { revenueAccountName: line.revenue_group_name }
      : {}),
  };
}

/** The accounts a deduction can be booked on: the tenant's active revenue groups. */
export async function listDeductionAccounts(
  db: Pick<Prisma.TransactionClient, 'revenueGroup'>,
  tenantId: string,
) {
  const groups = await db.revenueGroup.findMany({
    where: { tenant_id: tenantId, is_active: true },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, account_number: true },
  });
  return groups.map((group) => ({
    id: group.id,
    name: group.name,
    accountNumber: group.account_number,
  }));
}
