import { Prisma } from '@prisma/client';
import {
  invoiceCredit,
  uncreditedDrop,
} from '../../vehicle-stock/loan/vehicle-loan.split.js';
import { calendarDateInTimeZone } from '../../sales/helpers/invoice-number.helpers.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { ACCOUNT_NUMBER_PATTERN } from '../revenue-group.rules.js';
import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import { parseAllocation } from './accounting-export-booking-rows.js';
import { computeSnapshotHash } from './accounting-export-hash.js';
import { TRADE_IN_ACCOUNT_MISSING_MESSAGE } from './accounting-export-margin.js';
import { buildExportInstantFilter } from './accounting-export-period.js';
import {
  plainRow,
  toBlockers,
} from './accounting-export-vehicle-booking-row.js';
import type {
  AccountingExportBlockerCode,
  AccountingExportCandidate,
} from './accounting-export.types.js';

/**
 * AUT-4602: a trade-in value agreed anew, exported once. After the invoice the debtor owes the difference
 * out of the trade-in account. A car already booked into stock leaves the stock account by the same amount.
 */

const CORRECTION_SELECT = {
  id: true,
  old_value: true,
  new_value: true,
  invoiced: true,
  stock_booked: true,
  applied_at: true,
  export_booked_at: true,
  vehicle_sale: {
    select: {
      id: true,
      invoice: {
        select: {
          invoice_number: true,
          items: { select: { accounting_snapshot: true } },
        },
      },
    },
  },
  vehicle_purchase: {
    select: {
      purchase_number: true,
      site_id: true,
      payable_cancelled_at: true,
      export_booked_at: true,
      loan: { select: { amount: true } },
      customer: {
        select: { first_name: true, last_name: true, company_name: true },
      },
    },
  },
} satisfies Prisma.VehicleTradeInRevaluationSelect;

export type ExportTradeInCorrection =
  Prisma.VehicleTradeInRevaluationGetPayload<{
    select: typeof CORRECTION_SELECT;
  }>;

/** With one account for stock and trade-ins the sale invoice books the car itself. */
function booksStock(
  correction: ExportTradeInCorrection,
  rules: AccountingExportAllocationRules,
): boolean {
  const { payable_cancelled_at: cancelled, export_booked_at: booked } =
    correction.vehicle_purchase;
  return (
    correction.stock_booked &&
    // Cancelled before any export: the car was never booked, so nothing comes off the stock account.
    !(cancelled && !booked) &&
    rules.marginScheme.tradeInAccount !== rules.vehiclePurchaseStockAccount
  );
}

/**
 * AUT-4601: with one account for stock and trade-ins, the part of the drop the invoice had not credited
 * (the loan took it) still has to leave that account for a car in stock. It is owed like the bank share,
 * against the account of private sellers. A draft value needs it only if the car was exported before.
 */
function uncreditedStock(
  correction: ExportTradeInCorrection,
  rules: AccountingExportAllocationRules,
): Prisma.Decimal {
  const { loan, payable_cancelled_at, export_booked_at } =
    correction.vehicle_purchase;
  const exportedBefore =
    export_booked_at !== null && export_booked_at < correction.applied_at!;
  const due =
    correction.stock_booked &&
    (correction.invoiced || exportedBefore) &&
    !(payable_cancelled_at && !export_booked_at) &&
    Boolean(rules.vehiclePurchaseStockAccount) &&
    rules.marginScheme.tradeInAccount === rules.vehiclePurchaseStockAccount;
  return due
    ? uncreditedDrop(correction.old_value, correction.new_value, loan)
    : new Prisma.Decimal(0);
}

/** A correction that moves no money on any account is not exported. */
function hasRows(
  correction: ExportTradeInCorrection,
  rules: AccountingExportAllocationRules,
): boolean {
  return (
    (correction.invoiced && creditDifference(correction).gt(0)) ||
    booksStock(correction, rules) ||
    uncreditedStock(correction, rules).gt(0)
  );
}

function debtorAccountOf(correction: ExportTradeInCorrection): string {
  return (
    correction.vehicle_sale.invoice?.items
      .map((item) => parseAllocation(item.accounting_snapshot)?.debtorAccount)
      .find(Boolean) ?? ''
  );
}

function sellerAccountIssues(
  correction: ExportTradeInCorrection,
  rules: AccountingExportAllocationRules,
): { code: AccountingExportBlockerCode; message: string }[] {
  const needed = uncreditedStock(correction, rules).gt(0);
  if (
    !needed ||
    ACCOUNT_NUMBER_PATTERN.test(rules.vehiclePurchaseSellerAccount ?? '')
  ) {
    return [];
  }
  return [
    {
      code: 'VEHICLE_SELLER_ACCOUNT_MISSING',
      message:
        'Creditor account for private vehicle sellers is missing in the export profile.',
    },
  ];
}

function correctionIssues(
  correction: ExportTradeInCorrection,
  rules: AccountingExportAllocationRules,
): { code: AccountingExportBlockerCode; message: string }[] {
  const issues: { code: AccountingExportBlockerCode; message: string }[] = [];
  const tradeInAccount = rules.marginScheme.tradeInAccount ?? '';
  if (!ACCOUNT_NUMBER_PATTERN.test(tradeInAccount)) {
    issues.push({
      code: 'TRADE_IN_ACCOUNT_MISSING',
      message: TRADE_IN_ACCOUNT_MISSING_MESSAGE,
    });
  }
  if (booksStock(correction, rules) && !rules.vehiclePurchaseStockAccount) {
    issues.push({
      code: 'VEHICLE_STOCK_ACCOUNT_MISSING',
      message: 'Vehicle stock account is missing in the export profile.',
    });
  }
  issues.push(...sellerAccountIssues(correction, rules));
  if (correction.invoiced && !debtorAccountOf(correction)) {
    issues.push({
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      message: `Invoice ${correction.vehicle_sale.invoice?.invoice_number ?? ''} has no frozen debtor account.`,
    });
  }
  return issues;
}

/** AUT-4601: with a loan the invoice had only credited the seller's part, so only that comes back. */
export function creditDifference(
  correction: Pick<ExportTradeInCorrection, 'old_value' | 'new_value'> & {
    vehicle_purchase: Pick<ExportTradeInCorrection['vehicle_purchase'], 'loan'>;
  },
) {
  const { loan } = correction.vehicle_purchase;
  return invoiceCredit(correction.old_value, loan).sub(
    invoiceCredit(correction.new_value, loan),
  );
}

type Posting = [
  line: string,
  amount: Prisma.Decimal,
  account: string,
  counterAccount: string,
];

/** What moves: the customer owes again, and the stock account gives the lost value back. */
function correctionPostings(
  correction: ExportTradeInCorrection,
  rules: AccountingExportAllocationRules,
): Posting[] {
  const tradeInAccount = rules.marginScheme.tradeInAccount ?? '';
  const stockAccount = rules.vehiclePurchaseStockAccount ?? '';
  const postings: Posting[] = [];
  if (correction.invoiced) {
    postings.push([
      'debtor',
      creditDifference(correction),
      debtorAccountOf(correction),
      tradeInAccount,
    ]);
  }
  if (booksStock(correction, rules)) {
    postings.push([
      'stock',
      correction.old_value.sub(correction.new_value),
      tradeInAccount,
      stockAccount,
    ]);
  }
  postings.push([
    'loan',
    uncreditedStock(correction, rules),
    rules.vehiclePurchaseSellerAccount ?? '',
    stockAccount,
  ]);
  return postings.filter(([, amount]) => amount.gt(0));
}

/** The counter entries of one correction. */
function correctionRows(
  correction: ExportTradeInCorrection,
  rules: AccountingExportAllocationRules,
) {
  const purchase = correction.vehicle_purchase;
  const invoiceNumber = correction.vehicle_sale.invoice?.invoice_number ?? '';
  return correctionPostings(correction, rules).map(
    ([line, amount, account, counterAccount]) => ({
      ...plainRow({
        id: correction.id,
        kind: 'VEHICLE_TRADE_IN_CORRECTION' as const,
        number: purchase.purchase_number,
        date: calendarDateInTimeZone(correction.applied_at!),
        amount,
        account,
        counterAccount,
        text: `Korr. ${purchase.purchase_number} ${invoiceNumber}`,
      }),
      lineId: `${correction.id}:${line}`,
    }),
  );
}

function partyName(
  customer: {
    company_name?: string | null;
    first_name?: string | null;
    last_name?: string | null;
  } | null,
): string {
  if (customer?.company_name) return customer.company_name;
  return [customer?.first_name, customer?.last_name].filter(Boolean).join(' ');
}

export function buildTradeInCorrectionCandidate(
  correction: ExportTradeInCorrection,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  const purchase = correction.vehicle_purchase;
  const date = calendarDateInTimeZone(correction.applied_at!);
  const amount = correction.old_value.sub(correction.new_value);
  const head = {
    id: correction.id,
    kind: 'VEHICLE_TRADE_IN_CORRECTION' as const,
    number: purchase.purchase_number,
  };
  const tradeInAccount = rules.marginScheme.tradeInAccount ?? '';
  const debtorAccount = debtorAccountOf(correction);
  const blockers = toBlockers(correctionIssues(correction, rules), head);
  return {
    ...head,
    date,
    siteId: purchase.site_id ?? '',
    linkedId: correction.vehicle_sale.id,
    snapshotHash: computeSnapshotHash({
      id: correction.id,
      date,
      total: amount.toFixed(2),
      debtorAccount,
      creditor: tradeInAccount,
    }),
    rows: blockers.length > 0 ? [] : correctionRows(correction, rules),
    blockers,
    partyName: partyName(purchase.customer),
    grossTotal: amount.toFixed(2),
  };
}

export async function findExportCorrections(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<ExportTradeInCorrection[]> {
  return prisma.vehicleTradeInRevaluation.findMany({
    where: {
      tenant_id: tenantId,
      applied_at: buildExportInstantFilter(dateFrom, dateTo),
      OR: [{ invoiced: true }, { stock_booked: true }],
      vehicle_purchase: {
        tenant_id: tenantId,
        site: { legal_entity_id: legalEntityId },
      },
    },
    select: CORRECTION_SELECT,
    orderBy: [{ applied_at: 'asc' }, { id: 'asc' }],
  });
}

/** Profiles without trade-in postings (RZL, BMD) get the correction by hand, like the sale itself. */
export function buildTradeInCorrectionCandidates(
  corrections: readonly ExportTradeInCorrection[],
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate[] {
  if (!rules.marginScheme.switchable) return [];
  return corrections
    .filter((row) => hasRows(row, rules))
    .map((row) => {
      const candidate = buildTradeInCorrectionCandidate(row, rules);
      return row.export_booked_at
        ? { ...candidate, alreadyExported: true }
        : candidate;
    });
}
