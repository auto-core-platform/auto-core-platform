import { Prisma } from '@prisma/client';
import { invoiceCredit } from '../../vehicle-stock/loan/vehicle-loan.split.js';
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

function debtorAccountOf(correction: ExportTradeInCorrection): string {
  return (
    correction.vehicle_sale.invoice?.items
      .map((item) => parseAllocation(item.accounting_snapshot)?.debtorAccount)
      .find(Boolean) ?? ''
  );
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
  if (correction.invoiced && !debtorAccountOf(correction)) {
    issues.push({
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      message: `Invoice ${correction.vehicle_sale.invoice?.invoice_number ?? ''} has no frozen debtor account.`,
    });
  }
  return issues;
}

/** AUT-4601: with a loan the invoice had only credited the seller's part, so only that comes back. */
function creditDifference(correction: ExportTradeInCorrection) {
  const { loan } = correction.vehicle_purchase;
  return invoiceCredit(correction.old_value, loan).sub(
    invoiceCredit(correction.new_value, loan),
  );
}

/** The counter entries: what the customer owes again, and what the car in stock is worth less. */
function correctionRows(
  correction: ExportTradeInCorrection,
  rules: AccountingExportAllocationRules,
) {
  const purchase = correction.vehicle_purchase;
  const tradeInAccount = rules.marginScheme.tradeInAccount ?? '';
  const invoiceNumber = correction.vehicle_sale.invoice?.invoice_number ?? '';
  const owedAgain = creditDifference(correction);
  const row = (
    line: string,
    amount: Prisma.Decimal,
    account: string,
    counterAccount: string,
  ) => ({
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
  });
  return [
    ...(correction.invoiced && owedAgain.gt(0)
      ? [row('debtor', owedAgain, debtorAccountOf(correction), tradeInAccount)]
      : []),
    ...(booksStock(correction, rules)
      ? [
          row(
            'stock',
            correction.old_value.sub(correction.new_value),
            tradeInAccount,
            rules.vehiclePurchaseStockAccount ?? '',
          ),
        ]
      : []),
  ];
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
    .filter(
      (row) =>
        (row.invoiced && creditDifference(row).gt(0)) || booksStock(row, rules),
    )
    .map((row) => {
      const candidate = buildTradeInCorrectionCandidate(row, rules);
      return row.export_booked_at
        ? { ...candidate, alreadyExported: true }
        : candidate;
    });
}
