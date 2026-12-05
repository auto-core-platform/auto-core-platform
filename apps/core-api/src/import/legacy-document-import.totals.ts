import { ImportRowAction } from '@prisma/client';
import type {
  DryRunRowResult,
  ImportDocumentTotalsBucket,
  ImportDocumentTotalsControl,
  ImportJobTotals,
} from './import.types.js';
import {
  formatMoneyFromCents,
  formatSignedMoneyFromCents,
  tryParseMoneyToCents,
} from './migration-money.util.js';

type Sums = {
  row_count: number;
  net: bigint;
  vat: bigint;
  gross: bigint;
};

const bucketKey = (yearMonth: string, docType: string) =>
  `${yearMonth}:${docType}`;

const cents = (value: string | undefined) =>
  tryParseMoneyToCents(value ?? '0.00') ?? 0n;

function emptySums(): Sums {
  return { row_count: 0, net: 0n, vat: 0n, gross: 0n };
}

function addDocument(into: Map<string, Sums>, row: DryRunRowResult): void {
  const doc = row.normalized as Record<string, string> | null;
  if (
    row.action === ImportRowAction.ERROR ||
    doc?.record_kind !== 'DOCUMENT' ||
    (doc.doc_type !== 'INVOICE' && doc.doc_type !== 'CREDIT_MEMO')
  ) {
    return;
  }
  const key = bucketKey(doc.doc_date.slice(0, 7), doc.doc_type);
  const sums = into.get(key) ?? emptySums();
  sums.row_count += 1;
  sums.net += cents(doc.net_total);
  sums.vat += cents(doc.vat_total);
  sums.gross += cents(doc.gross_total);
  into.set(key, sums);
}

function fromBucket(bucket: ImportDocumentTotalsBucket): Sums {
  return {
    row_count: bucket.row_count,
    net: cents(bucket.net),
    vat: cents(bucket.vat),
    gross: cents(bucket.gross),
  };
}

function controlSums(control: ImportDocumentTotalsControl): Sums {
  return {
    row_count: control.row_count,
    net: cents(control.net),
    vat: cents(control.vat),
    gross: cents(control.gross),
  };
}

const money = (value: bigint) => formatMoneyFromCents(value);

function toBucket(
  yearMonth: string,
  docType: string,
  total: Sums,
  control: Sums | null,
): ImportDocumentTotalsBucket {
  return {
    year_month: yearMonth,
    doc_type: docType as ImportDocumentTotalsBucket['doc_type'],
    row_count: total.row_count,
    net: money(total.net),
    vat: money(total.vat),
    gross: money(total.gross),
    control: control && {
      row_count: control.row_count,
      net: money(control.net),
      vat: money(control.vat),
      gross: money(control.gross),
    },
    difference: control && {
      row_count: total.row_count - control.row_count,
      net: formatSignedMoneyFromCents(total.net - control.net),
      vat: formatSignedMoneyFromCents(total.vat - control.vat),
      gross: formatSignedMoneyFromCents(total.gross - control.gross),
    },
  };
}

/**
 * Adds the planned documents per year-month and type to the totals and compares each bucket with the
 * manifest control sums. The sums accumulate when rows arrive in pages; a control bucket without any
 * file row is reported with zero totals so the missing month shows up as a difference.
 */
export function addDocumentTotals(
  totals: ImportJobTotals,
  rows: DryRunRowResult[],
  control: ImportDocumentTotalsControl[] | null,
): ImportJobTotals {
  const sums = new Map<string, Sums>();
  for (const bucket of totals.document_totals ?? []) {
    sums.set(bucketKey(bucket.year_month, bucket.doc_type), fromBucket(bucket));
  }
  for (const row of rows) {
    addDocument(sums, row);
  }
  const controls = new Map(
    (control ?? []).map((c) => [
      bucketKey(c.year_month, c.doc_type),
      controlSums(c),
    ]),
  );
  for (const key of controls.keys()) {
    sums.set(key, sums.get(key) ?? emptySums());
  }
  const buckets = [...sums.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, total]) => {
      const [yearMonth, docType] = key.split(':');
      return toBucket(
        yearMonth,
        docType,
        total,
        control === null ? null : (controls.get(key) ?? emptySums()),
      );
    });
  return { ...totals, document_totals: buckets };
}
