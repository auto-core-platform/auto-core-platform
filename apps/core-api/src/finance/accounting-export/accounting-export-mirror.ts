import { Prisma } from '@prisma/client';
import { ACCOUNT_NUMBER_PATTERN } from '../revenue-group.rules.js';
import {
  allocationRulesForProfile,
  type AccountingExportAllocationRules,
} from './accounting-export-allocation-rules.js';
import { manifestKey, readManifest } from './accounting-export-manifest.js';
import { bookingRowGroups } from './accounting-export-row-grouping.js';
import { withWritableSupplierNumber } from './accounting-export-supplier-numbers.js';
import {
  isPlainBookingKind,
  type AccountingExportBookingRow,
  type AccountingExportCandidate,
  type AccountingExportDocumentKind,
  type AccountingExportProfileSnapshot,
} from './accounting-export.types.js';
import {
  exportFileFormat,
  numberInFile,
  readWrittenRows,
  type ExportFileFormat,
  type WrittenRow,
} from './accounting-export-written-rows.js';

/**
 * AUT-4888: a counter booking mirrors the rows of the file that holds its document, not what today's settings would
 * book. The document is built again with the profile of that run, which gives its rows and their net and tax; the
 * accounts and tax keys then come from the stored file, because supplier accounts are not part of the profile.
 */
type DeliveredSource = {
  kind: AccountingExportDocumentKind;
  id: string;
  /**
   * `document`: the file decides the accounts only. A cancelled car purchase takes back its current price, since a
   * value agreed anew has a booking of its own; a down payment credit is restored by what is open today.
   */
  amountsFrom: 'file' | 'document';
  /** The delivered document as the given rules book it. */
  original(
    rules: AccountingExportAllocationRules,
    isDelivered: boolean,
  ): AccountingExportCandidate;
  reverse(original: AccountingExportCandidate): AccountingExportCandidate;
  /** Whether the given rules book the document at all. */
  isBooked?(rules: AccountingExportAllocationRules): boolean;
};

/** A candidate that may take back a delivered document. */
export type CounterCandidate = AccountingExportCandidate & {
  takesBack?: DeliveredSource;
};

/** The counter booking by the given rules, with what is needed to mirror the file later. */
export function counterBooking(
  rules: AccountingExportAllocationRules,
  source: Omit<DeliveredSource, 'kind' | 'id'>,
): CounterCandidate {
  const original = source.original(rules, false);
  return {
    ...source.reverse(original),
    takesBack: { ...source, kind: original.kind, id: original.id },
  };
}

/** A supplier without an account blocks the document; once it is delivered, the file names the account. */
export function withReadableAccount<
  T extends { account_number: string | null },
>(vendor: T): T {
  return ACCOUNT_NUMBER_PATTERN.test(vendor.account_number?.trim() ?? '')
    ? vendor
    : { ...vendor, account_number: '1' };
}

type DeliveringRun = {
  format: ExportFileFormat;
  rules: AccountingExportAllocationRules;
  serializerParams: unknown;
  rows: WrittenRow[];
};

const key = ({ kind, id }: Pick<DeliveredSource, 'kind' | 'id'>) =>
  manifestKey({ kind, id });

async function loadDeliveringRuns(
  client: Pick<Prisma.TransactionClient, 'accountingExport'>,
  scope: { tenantId: string; legalEntityId: string },
  sources: readonly DeliveredSource[],
  currentRules: AccountingExportAllocationRules,
): Promise<Map<string, DeliveringRun>> {
  if (sources.length === 0) return new Map();
  const runs = await client.accountingExport.findMany({
    where: {
      tenant_id: scope.tenantId,
      legal_entity_id: scope.legalEntityId,
      withdrawn_at: null,
      OR: sources.map(({ id, kind }) => ({
        document_manifest: { array_contains: [{ id, kind }] },
      })),
    },
    select: {
      document_manifest: true,
      profile_snapshot: true,
      file_bytes: true,
    },
  });
  const wanted = new Set(sources.map(key));
  return new Map(
    runs.flatMap((run) => {
      const keys = readManifest(run.document_manifest)
        .map(manifestKey)
        .filter((entry) => wanted.has(entry));
      if (keys.length === 0) return [];
      const profile =
        run.profile_snapshot as AccountingExportProfileSnapshot | null;
      const format = exportFileFormat(profile?.profileCode ?? null);
      const delivering: DeliveringRun = {
        format,
        rules: profile
          ? allocationRulesForProfile(
              profile.profileCode,
              profile.serializerParams,
            )
          : currentRules,
        serializerParams: profile?.serializerParams,
        rows: readWrittenRows(format, run.file_bytes),
      };
      return keys.map((entry) => [entry, delivering] as const);
    }),
  );
}

type Booking = Pick<
  AccountingExportBookingRow,
  'polarity' | 'gross' | 'debtorAccount' | 'revenueAccount' | 'bookingText'
>;

const signed = (side: 'S' | 'H', gross: string) =>
  side === 'S' ? new Prisma.Decimal(gross) : new Prisma.Decimal(gross).neg();

const total = (amounts: Prisma.Decimal[]) =>
  amounts.reduce((sum, amount) => sum.add(amount), new Prisma.Decimal(0));

/**
 * The file names no document id. Suppliers can use the same number, so the amount decides, then the account the
 * supplier has today. When two documents still fit, none is taken.
 */
function rowsOfDocument(
  written: WrittenRow[],
  bookings: readonly Booking[],
): WrittenRow[] | null {
  const expected = total(
    bookings.map(({ polarity, gross }) => signed(polarity, gross)),
  );
  const fits = (rows: WrittenRow[]) =>
    rows.length > 0 &&
    total(rows.map(({ side, gross }) => signed(side, gross))).equals(expected);
  if (fits(written)) return written;
  const accounts = [...new Set(written.map(({ account }) => account))]
    .map((account) => written.filter((row) => row.account === account))
    .filter(fits);
  return (
    accounts.find(([row]) => row.account === bookings[0]?.debtorAccount) ??
    (accounts.length === 1 ? accounts[0] : null)
  );
}

/** Of several rows that fit, the accounts tell which one belongs to the line, then the amount. */
const likeness = (booking: Booking, row: WrittenRow) =>
  (row.account === booking.debtorAccount ? 2 : 0) +
  (row.counterAccount === booking.revenueAccount ? 2 : 0) +
  (row.gross === booking.gross ? 1 : 0);

/** One written row per booking, or null when a booking has none left. */
function pair(
  bookings: readonly Booking[],
  written: readonly WrittenRow[],
  fits: (booking: Booking, row: WrittenRow) => boolean,
): WrittenRow[] | null {
  const open = [...written];
  const pairs: WrittenRow[] = [];
  for (const booking of bookings) {
    const fitting = open.filter(
      (row) => row.side === booking.polarity && fits(booking, row),
    );
    if (fitting.length === 0) return null;
    const row = fitting.reduce((best, next) =>
      likeness(booking, next) > likeness(booking, best) ? next : best,
    );
    open.splice(open.indexOf(row), 1);
    pairs.push(row);
  }
  return pairs;
}

function onWrittenAccounts(
  row: AccountingExportBookingRow,
  written: WrittenRow,
  format: ExportFileFormat,
): AccountingExportBookingRow {
  const accounts = {
    ...row,
    debtorAccount: written.account,
    revenueAccount: written.counterAccount,
  };
  if (format === 'DATEV') return { ...accounts, buKey: written.taxKey || null };
  return isPlainBookingKind(row.documentKind)
    ? accounts
    : { ...accounts, roundingSteuercode: written.taxKey };
}

/** The lines of the document add up differently today: its rows are taken from the file as they are. */
function rowFromFile(
  written: WrittenRow,
  rows: readonly AccountingExportBookingRow[],
  format: ExportFileFormat,
): AccountingExportBookingRow {
  const sameSide = rows.filter((row) => row.polarity === written.side);
  const like =
    sameSide.find((row) => row.revenueAccount === written.counterAccount) ??
    sameSide[0] ??
    rows[0];
  const gross = new Prisma.Decimal(written.gross);
  const tax = written.tax
    ? new Prisma.Decimal(written.tax)
    : gross.sub(
        gross
          .div(new Prisma.Decimal(like.taxRate).div(100).add(1))
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
      );
  const { lineReversed, ...line } = like;
  const isReversed = (written.side === like.polarity) === Boolean(lineReversed);
  return onWrittenAccounts(
    {
      ...line,
      polarity: written.side,
      net: gross.sub(tax).toFixed(2),
      tax: tax.toFixed(2),
      gross: gross.toFixed(2),
      ...(isReversed ? { lineReversed: true } : {}),
    },
    written,
    format,
  );
}

/** The rows of the delivered document, searched in its file by the number and texts of `shown`. */
function findWritten(
  { amountsFrom }: DeliveredSource,
  rows: readonly AccountingExportBookingRow[],
  shown: readonly AccountingExportBookingRow[],
  run: DeliveringRun,
): AccountingExportBookingRow[] | null {
  const groups = bookingRowGroups(shown, run.serializerParams);
  const bookings = groups.map((group): Booking => ({
    ...shown[group[0]],
    gross: total(
      group.map((index) => new Prisma.Decimal(shown[index].gross)),
    ).toFixed(2),
  }));
  const number = numberInFile(run.format, shown[0].documentNumber);
  const sameNumber = run.rows.filter((row) => row.number === number);
  const texts = new Set(bookings.map(({ bookingText }) => bookingText));
  const sameText = sameNumber.filter(({ text }) => texts.has(text));
  const onAccounts = (pairs: WrittenRow[]) => {
    const mirrored = [...rows];
    groups.forEach((group, position) => {
      for (const index of group) {
        mirrored[index] = onWrittenAccounts(
          rows[index],
          pairs[position],
          run.format,
        );
      }
    });
    return mirrored;
  };

  if (amountsFrom === 'document') {
    const pairs = pair(
      bookings,
      sameText,
      (booking, { text }) => text === booking.bookingText,
    );
    return pairs && onAccounts(pairs);
  }
  // Files written before a booking text changed are found by number and amount alone.
  const written =
    rowsOfDocument(sameText, bookings) ?? rowsOfDocument(sameNumber, bookings);
  if (!written) return null;
  const pairs =
    written.length === bookings.length
      ? pair(bookings, written, (booking, { gross }) => gross === booking.gross)
      : null;
  return pairs
    ? onAccounts(pairs)
    : written.map((row) => rowFromFile(row, rows, run.format));
}

/** The rows of the delivered document as its file holds them, or null when they cannot be told apart. */
function asWritten(
  source: DeliveredSource,
  original: AccountingExportCandidate,
  run: DeliveringRun,
): AccountingExportBookingRow[] | null {
  const { rows } = original;
  if (rows.length === 0) return null;
  const { rows: writable } = withWritableSupplierNumber(original, run.rules);
  return (
    findWritten(source, rows, writable, run) ??
    // Files written before AUT-4949 hold a number with U+FFFD as it was given.
    findWritten(source, rows, rows, run)
  );
}

function mirror(
  { takesBack, ...candidate }: CounterCandidate,
  runs: ReadonlyMap<string, DeliveringRun>,
  current: AccountingExportAllocationRules,
): AccountingExportCandidate[] {
  if (!takesBack) return [candidate];
  const run = runs.get(key(takesBack));
  const isBooked = (rules: AccountingExportAllocationRules) =>
    takesBack.isBooked?.(rules) ?? true;
  if (!run) return isBooked(current) ? [candidate] : [];
  const notFound = { ...candidate, onCurrentSettings: true };
  // Accounts and tax keys of one format mean nothing in the file of another.
  if (run.format !== current.fileFormat) {
    return isBooked(current) ? [notFound] : [];
  }
  if (!isBooked(run.rules)) return [];
  const original = takesBack.original(run.rules, true);
  const rows = asWritten(takesBack, original, run);
  if (!rows) return [notFound];
  return [
    {
      ...candidate,
      rows: takesBack.reverse({ ...original, rows }).rows,
      blockers: [],
    },
  ];
}

/** Gives every open counter booking the accounts and tax keys of the file that holds its document. */
export async function mirrorDeliveredRows(
  client: Pick<Prisma.TransactionClient, 'accountingExport'>,
  scope: { tenantId: string; legalEntityId: string },
  candidates: readonly CounterCandidate[],
  rules: AccountingExportAllocationRules,
  delivered: ReadonlySet<string>,
): Promise<AccountingExportCandidate[]> {
  // A counter booking that is in a file itself is never written again, so its file is not read.
  const open = candidates.flatMap((candidate) =>
    candidate.takesBack &&
    !delivered.has(manifestKey(candidate)) &&
    delivered.has(key(candidate.takesBack))
      ? [candidate.takesBack]
      : [],
  );
  const runs = await loadDeliveringRuns(client, scope, open, rules);
  return candidates.flatMap((candidate) => mirror(candidate, runs, rules));
}
