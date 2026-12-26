import { PaymentStatus, Prisma } from '@prisma/client';
import {
  loadBankIgnoreInfo,
  type BankIgnoreInfo,
} from '../../../bank-reconciliation/bank-ignore-info.js';
import { loadFilingCustomerNames } from '../../../bank-reconciliation/bank-legacy-filing.js';
import { buildExportDocumentDateFilter } from '../accounting-export-period.js';
import type { NotExportedKind } from './not-exported-kinds.js';
import { loadLeftOutPaymentIds } from './not-exported-left-out-payments.js';
import type { NotExportedScope } from './not-exported-scope.js';

const ZERO = new Prisma.Decimal(0);

/** One EUR credit of a bank statement, split into what is in the booking file and what is not. */
export type BankCredit = {
  id: string;
  iban: string;
  /** Booking day (`yyyy-MM-dd`). */
  date: string;
  amount: Prisma.Decimal;
  exported: Prisma.Decimal;
  /** Booked payments the export leaves out; the list shows them as documents. */
  leftOut: Prisma.Decimal;
  /** Sites of the payments booked from this credit. */
  siteIds: string[];
  status: 'UNMATCHED' | 'MATCHED' | 'IGNORED';
  bankRef: string;
  referenceText: string | null;
  remitterName: string | null;
  notExported: {
    id: string;
    kind: NotExportedKind;
    amount: Prisma.Decimal;
    reference: string;
    party: string | null;
    reason: string | null;
    reasonCode: 'SUPPLIER_BONUS' | null;
  } | null;
};

const CREDIT_SELECT = {
  id: true,
  receiving_iban: true,
  booking_date: true,
  amount: true,
  status: true,
  bank_ref: true,
  reference_text: true,
  remitter_name: true,
} satisfies Prisma.BankTransactionSelect;

type CreditRow = Prisma.BankTransactionGetPayload<{
  select: typeof CREDIT_SELECT;
}> & {
  payments: {
    id: string;
    invoice_id: string;
    site_id: string;
    amount: Prisma.Decimal;
    export_booked_at: Date | null;
  }[];
  legacy_filings: {
    id: string;
    doc_no: string;
    legacy_document_id: string;
  }[];
};

type Context = {
  fromStatement: boolean;
  leftOutIds: ReadonlySet<string>;
  names: ReadonlyMap<string, string>;
  ignore: BankIgnoreInfo | undefined;
};

function legacyPart(
  row: CreditRow,
  filing: CreditRow['legacy_filings'][number],
  names: Context['names'],
): BankCredit['notExported'] {
  return {
    id: filing.id,
    kind: 'LEGACY_OPEN_ITEM_PAYMENT',
    amount: row.amount,
    reference: filing.doc_no,
    party: names.get(filing.legacy_document_id) || row.remitter_name,
    reason: null,
    reasonCode: null,
  };
}

/**
 * How an ignored credit is listed. Money filed as customer credit has its own entry (AUT-2925), so it only
 * counts in the control total here.
 */
function ignoredAs(ignore: BankIgnoreInfo | undefined) {
  if (ignore?.filedAs === 'CUSTOMER_CREDIT') {
    return {
      kind: 'CUSTOMER_CREDIT' as const,
      reason: null,
      reasonCode: null,
    };
  }
  return {
    kind: 'IGNORED_CREDIT' as const,
    reason: ignore?.reason ?? null,
    reasonCode: ignore?.filedAs === 'SUPPLIER_BONUS' ? ignore.filedAs : null,
  };
}

/** An ignored credit, or the rest next to the booked part of a credit; an open credit stays as difference. */
function restPart(
  row: CreditRow,
  settled: Prisma.Decimal,
  ignore: BankIgnoreInfo | undefined,
): BankCredit['notExported'] {
  const ignored = row.status === 'IGNORED';
  const open = row.status === 'UNMATCHED' || (!ignored && !row.payments.length);
  const rest = row.amount.minus(settled);
  if (open || rest.lte(0)) return null;
  return {
    id: row.id,
    ...(ignored
      ? ignoredAs(ignore)
      : { kind: 'OVERPAYMENT_REST' as const, reason: null, reasonCode: null }),
    amount: rest,
    reference: row.reference_text || row.bank_ref,
    party: row.remitter_name,
  };
}

function notExportedPart(
  row: CreditRow,
  settled: Prisma.Decimal,
  { names, ignore }: Context,
): BankCredit['notExported'] {
  const filing = row.legacy_filings[0];
  return filing
    ? legacyPart(row, filing, names)
    : restPart(row, settled, ignore);
}

function toBankCredit(row: CreditRow, context: Context): BankCredit {
  const sum = (payments: CreditRow['payments']) =>
    payments.reduce((total, payment) => total.plus(payment.amount), ZERO);
  const settled = sum(row.payments);
  const booked = context.fromStatement
    ? row.payments
    : row.payments.filter((payment) => payment.export_booked_at);
  const leftOut = context.fromStatement
    ? []
    : row.payments.filter(
        (payment) =>
          !payment.export_booked_at && context.leftOutIds.has(payment.id),
      );
  return {
    id: row.id,
    iban: row.receiving_iban,
    date: row.booking_date.toISOString().slice(0, 10),
    amount: row.amount,
    exported: sum(booked),
    leftOut: sum(leftOut),
    siteIds: row.payments.map((payment) => payment.site_id),
    status: row.status,
    bankRef: row.bank_ref,
    referenceText: row.reference_text,
    remitterName: row.remitter_name,
    notExported: notExportedPart(row, settled, context),
  };
}

/**
 * The company's EUR credits booked in the period. A credit that a return debit took back again is no money
 * received and is left out.
 */
export async function loadBankCredits(
  scope: NotExportedScope,
): Promise<BankCredit[]> {
  const { prisma, tenantId, legalEntityId, dateFrom, dateTo } = scope;
  const rows: CreditRow[] = await prisma.bankTransaction.findMany({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      is_credit: true,
      currency: 'EUR',
      booking_date: buildExportDocumentDateFilter(dateFrom, dateTo),
    },
    select: {
      ...CREDIT_SELECT,
      payments: {
        where: { tenant_id: tenantId, status: PaymentStatus.SETTLED },
        select: {
          id: true,
          invoice_id: true,
          site_id: true,
          amount: true,
          export_booked_at: true,
        },
      },
      legacy_filings: {
        where: { tenant_id: tenantId, reversed_at: null },
        select: { id: true, doc_no: true, legacy_document_id: true },
      },
    },
    orderBy: [{ booking_date: 'asc' }, { id: 'asc' }],
  });
  if (rows.length === 0) return [];
  const profile = await prisma.legalEntityAccountingProfile.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    select: { profile_code: true, serializer_params: true },
  });
  // Where the accounting program reads the bank statement itself, every booked payment is in the books.
  const fromStatement =
    (profile?.serializer_params as { customerPaymentSource?: unknown } | null)
      ?.customerPaymentSource === 'BANK_STATEMENT';
  const unbooked = rows.flatMap((row) =>
    row.payments.filter((payment) => !payment.export_booked_at),
  );
  const [leftOutIds, names, ignored] = await Promise.all([
    loadLeftOutPaymentIds(
      scope,
      profile,
      fromStatement ? [] : unbooked.map((payment) => payment.invoice_id),
    ),
    loadFilingCustomerNames(
      prisma,
      tenantId,
      rows.flatMap((row) =>
        row.legacy_filings.map((filing) => filing.legacy_document_id),
      ),
    ),
    loadBankIgnoreInfo(
      prisma,
      tenantId,
      rows.filter((row) => row.status === 'IGNORED').map((row) => row.id),
    ),
  ]);
  return rows.flatMap((row) => {
    const ignore = ignored.get(row.id);
    if (row.status === 'IGNORED' && ignore?.returnDebitId) return [];
    return toBankCredit(row, { fromStatement, leftOutIds, names, ignore });
  });
}
