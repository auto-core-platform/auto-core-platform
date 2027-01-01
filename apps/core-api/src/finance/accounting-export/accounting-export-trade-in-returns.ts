import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { calendarDateInTimeZone } from '../../sales/helpers/invoice-number.helpers.js';
import { ACCOUNT_NUMBER_PATTERN } from '../revenue-group.rules.js';
import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import { buildBookingText } from './accounting-export-booking-rows.js';
import { debtorAccountOf } from './accounting-export-customer-payments.js';
import { computeSnapshotHash } from './accounting-export-hash.js';
import { manifestKey, readManifest } from './accounting-export-manifest.js';
import { TRADE_IN_ACCOUNT_MISSING_MESSAGE } from './accounting-export-margin.js';
import { buildExportInstantFilter } from './accounting-export-period.js';
import { creditDifference } from './accounting-export-trade-in-corrections.js';
import {
  plainRow,
  toBlockers,
} from './accounting-export-vehicle-booking-row.js';
import {
  exportFileFormat,
  numberInFile,
  readWrittenRows,
  type WrittenRow,
} from './accounting-export-written-rows.js';
import type {
  AccountingExportBlockerCode,
  AccountingExportCandidate,
  AccountingExportProfileSnapshot,
} from './accounting-export.types.js';

/**
 * AUT-4883: a sale taken back with its traded-in car returned. The credit note takes back the sale only, so the
 * trade-in value the invoice booked against the trade-in account gets one counter row on the day of the return.
 * The manifest of the run is the record that it was written (AUT-4672).
 */

/** The ledger row that takes the sale back; it names the day of the return. */
const TAKE_BACK_ENTRY = {
  entry_type: 'SALE',
  reversal_of_id: { not: null },
} satisfies Prisma.VehicleLedgerEntryWhereInput;

const RETURN_SELECT = {
  id: true,
  ledger_entries: {
    where: TAKE_BACK_ENTRY,
    select: { posting_date: true },
    take: 1,
  },
  trade_in_revaluations: {
    where: { applied_at: { not: null }, invoiced: true },
    select: { old_value: true, new_value: true },
  },
  trade_in_purchase: { select: { loan: { select: { amount: true } } } },
  invoice: {
    select: {
      id: true,
      invoice_number: true,
      site_id: true,
      snapshot: true,
      items: { select: { accounting_snapshot: true } },
      customer: {
        select: { company_name: true, first_name: true, last_name: true },
      },
    },
  },
} satisfies Prisma.VehicleSaleSelect;

export type ExportTradeInReturn = Prisma.VehicleSaleGetPayload<{
  select: typeof RETURN_SELECT;
}>;

/** A kept car leaves its part payment settled, a returned one has none left. */
export async function findExportTradeInReturns(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<ExportTradeInReturn[]> {
  const offset = { method: 'TRADE_IN_OFFSET' } as const;
  const sites = await prisma.site.findMany({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    select: { id: true },
  });
  return prisma.vehicleSale.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: sites.map((site) => site.id) },
      status: 'REVERSED',
      trade_in_purchase: { is: { tenant_id: tenantId, status: 'CANCELLED' } },
      ledger_entries: {
        some: {
          ...TAKE_BACK_ENTRY,
          posting_date: buildExportInstantFilter(dateFrom, dateTo),
        },
      },
      invoice: {
        is: {
          tenant_id: tenantId,
          legal_entity_id: legalEntityId,
          payments: {
            some: { ...offset, status: 'REVERSED' },
            none: { ...offset, status: 'SETTLED' },
          },
        },
      },
    },
    select: RETURN_SELECT,
    orderBy: [{ sale_number: 'asc' }, { id: 'asc' }],
  });
}

type Invoice = NonNullable<ExportTradeInReturn['invoice']>;

function invoicedOffset(invoice: Invoice): Prisma.Decimal {
  const { in_kind_offset: offset } = (invoice.snapshot ?? {}) as {
    in_kind_offset?: { amount: string };
  };
  return new Prisma.Decimal(offset?.amount ?? 0);
}

/**
 * What the exported rows still hold on the trade-in account: the value frozen on the invoice less the corrections
 * booked since (AUT-4602). Not the part payment: a loan changed later moves that without a row in any file.
 * Negative when the loan was removed before a correction, which then took back more than the invoice had credited.
 */
function openValue(sale: ExportTradeInReturn, invoice: Invoice) {
  const loan = sale.trade_in_purchase?.loan ?? null;
  return sale.trade_in_revaluations.reduce(
    (rest, { old_value, new_value }) =>
      rest.sub(
        creditDifference({ old_value, new_value, vehicle_purchase: { loan } }),
      ),
    invoicedOffset(invoice),
  );
}

/** The account the invoice's trade-in row has in the file, or null when the file holds no such row. */
function writtenAccount(
  written: WrittenRow[],
  invoice: Invoice,
  currentAccount: string,
): string | null {
  const number = invoice.invoice_number ?? '';
  const amount = invoicedOffset(invoice).toFixed(2);
  const text = buildBookingText({
    documentKind: 'INVOICE',
    documentNumber: number,
  });
  const accounts = written
    .filter(
      (row) =>
        row.gross === amount &&
        row.side === 'H' &&
        row.account === debtorAccountOf(invoice) &&
        row.number === numberInFile('DATEV', number) &&
        row.text === text,
    )
    .map((row) => row.counterAccount);
  if (accounts.includes(currentAccount)) return currentAccount;
  // The invoice appends its trade-in row last, after every other credited line.
  return accounts.at(-1) ?? null;
}

/** The trade-in account per invoice that is already in a file, read from that file; null when it has no such row. */
async function loadWrittenAccounts(
  client: Pick<Prisma.TransactionClient, 'accountingExport'>,
  scope: { tenantId: string; legalEntityId: string },
  invoices: readonly Invoice[],
  currentAccount: string,
): Promise<Map<string, string | null>> {
  if (invoices.length === 0) return new Map();
  const runs = await client.accountingExport.findMany({
    where: {
      tenant_id: scope.tenantId,
      legal_entity_id: scope.legalEntityId,
      withdrawn_at: null,
      OR: invoices.map(({ id }) => ({
        document_manifest: { array_contains: [{ id, kind: 'INVOICE' }] },
      })),
    },
    select: {
      document_manifest: true,
      profile_snapshot: true,
      file_bytes: true,
    },
  });
  return new Map(
    runs.flatMap((run) => {
      const keys = new Set(
        readManifest(run.document_manifest).map(manifestKey),
      );
      const profile =
        run.profile_snapshot as AccountingExportProfileSnapshot | null;
      const format = exportFileFormat(profile?.profileCode ?? null);
      // Only DATEV files hold a trade-in row.
      const written =
        format === 'DATEV' ? readWrittenRows(format, run.file_bytes) : [];
      return invoices
        .filter(({ id }) => keys.has(manifestKey({ kind: 'INVOICE', id })))
        .map(
          (invoice) =>
            [
              invoice.id,
              writtenAccount(written, invoice, currentAccount),
            ] as const,
        );
    }),
  );
}

function returnIssues(
  invoice: Invoice,
  debtorAccount: string,
  tradeInAccount: string,
): { code: AccountingExportBlockerCode; message: string }[] {
  const issues: { code: AccountingExportBlockerCode; message: string }[] = [];
  if (!ACCOUNT_NUMBER_PATTERN.test(tradeInAccount)) {
    issues.push({
      code: 'TRADE_IN_ACCOUNT_MISSING',
      message: TRADE_IN_ACCOUNT_MISSING_MESSAGE,
    });
  }
  if (!debtorAccount) {
    issues.push({
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      message: `Invoice ${invoice.invoice_number ?? ''} has no frozen debtor account.`,
    });
  }
  return issues;
}

function returnCandidate(
  sale: ExportTradeInReturn,
  invoice: Invoice,
  amount: Prisma.Decimal,
  tradeInAccount: string,
): AccountingExportCandidate {
  const number = invoice.invoice_number ?? '';
  const date = calendarDateInTimeZone(sale.ledger_entries[0].posting_date);
  const debtorAccount = debtorAccountOf(invoice);
  const head = {
    id: sale.id,
    kind: 'VEHICLE_TRADE_IN_RETURN' as const,
    number,
  };
  const blockers = toBlockers(
    returnIssues(invoice, debtorAccount, tradeInAccount),
    head,
  );
  const { customer } = invoice;
  const [account, counterAccount] = amount.gt(0)
    ? [debtorAccount, tradeInAccount]
    : [tradeInAccount, debtorAccount];
  return {
    ...head,
    date,
    siteId: invoice.site_id ?? '',
    linkedId: sale.id,
    snapshotHash: computeSnapshotHash({
      id: sale.id,
      date,
      total: amount.toFixed(2),
      debtorAccount,
    }),
    rows:
      blockers.length > 0
        ? []
        : [
            plainRow({
              ...head,
              date,
              amount: amount.abs(),
              account,
              counterAccount,
              text: `Storno Inzahlungnahme ${number}`,
            }),
          ],
    blockers,
    partyName:
      customer?.company_name ||
      [customer?.first_name, customer?.last_name].filter(Boolean).join(' '),
    grossTotal: amount.toFixed(2),
  };
}

/** Profiles without trade-in postings (RZL, BMD) get the return by hand, like the sale itself. */
export async function buildTradeInReturnCandidates(
  client: Pick<Prisma.TransactionClient, 'accountingExport'>,
  scope: { tenantId: string; legalEntityId: string },
  sales: readonly ExportTradeInReturn[],
  rules: AccountingExportAllocationRules,
  delivered: ReadonlySet<string>,
): Promise<AccountingExportCandidate[]> {
  if (!rules.marginScheme.switchable) return [];
  const open = sales.flatMap((sale) => {
    const { invoice } = sale;
    if (!invoice) return [];
    const amount = openValue(sale, invoice);
    return amount.isZero() ? [] : [{ sale, invoice, amount }];
  });
  const current = rules.marginScheme.tradeInAccount ?? '';
  const written = await loadWrittenAccounts(
    client,
    scope,
    // A return that is in a file itself is never written again.
    open.flatMap(({ sale, invoice }) =>
      invoicedOffset(invoice).gt(0) &&
      !delivered.has(
        manifestKey({ kind: 'VEHICLE_TRADE_IN_RETURN', id: sale.id }),
      )
        ? [invoice]
        : [],
    ),
    current,
  );
  return open.map(({ sale, invoice, amount }) => {
    const account = written.get(invoice.id);
    return {
      ...returnCandidate(sale, invoice, amount, account ?? current),
      ...(account === null ? { onCurrentSettings: true } : {}),
    };
  });
}
