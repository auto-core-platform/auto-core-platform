import { createHash } from 'node:crypto';
import { fiscalYearForDate } from './accounting-export-period.js';
import {
  buildReadableExportFilename,
  hasReadableFilenameInput,
} from './accounting-export-filename.js';
import {
  DATEV_ADMIN_HEADER_FIELD_COUNT,
  DATEV_BUCHUNGSSTAPEL_COLUMN_COUNT,
  DATEV_BUCHUNGSSTAPEL_COLUMN_HEADERS,
  DATEV_DATA_CATEGORY,
  DATEV_DATA_COLUMN_INDEX,
  DATEV_EXTF_VERSION,
  DATEV_FORMAT_NAME,
  DATEV_FORMAT_REVISION,
  DATEV_NOT_LOCKED,
  DATEV_PRODUCER_ID,
} from './datev-format.constants.js';
import {
  assertDatevEncodable,
  encodeDatevCsv,
  formatDatevDateDdMm,
  formatDatevDateDdMmYyyy,
  formatDatevMoney,
  formatDatevTimestampUtc,
  formatDatevYmd,
  joinDatevRow,
  quoteDatevField,
} from './datev-csv.util.js';
import { endOfMonth } from './not-exported/not-exported-months.js';
import { toDatevBelegfeld1 } from './datev-belegfeld.js';
import { isDatevSupplyPeriodEnabled } from '../accounting-profile/accounting-profile.serializer-params.js';
import type {
  AccountingExportBookingRow,
  AccountingExportProfileSnapshot,
} from './accounting-export.types.js';

export type DatevSerializerInput = {
  profile: AccountingExportProfileSnapshot;
  dateFrom: string;
  dateTo: string;
  createdAt: Date;
  rows: AccountingExportBookingRow[];
};

export type DatevSerializerResult = {
  bytes: Buffer;
  sha256: string;
  rowCount: number;
  byteLength: number;
  csvText: string;
};

function emptyAdminHeaderFields(): string[] {
  return Array.from({ length: DATEV_ADMIN_HEADER_FIELD_COUNT }, () => '');
}

/** First day (yyyy-MM-dd) of the fiscal year of the batch. */
function isoFiscalYearStart(input: DatevSerializerInput): string {
  const startMonth = input.profile.fiscalYearStartMonth ?? 1;
  const year = fiscalYearForDate(
    new Date(`${input.dateFrom}T00:00:00Z`),
    startMonth,
  );
  return `${year}-${String(startMonth).padStart(2, '0')}-01`;
}

/** Header field 17, at most 30 characters: `ACP 2026-10` for a full month, else `ACP 20261001-20261015` (AUT-4864). */
function batchName({ dateFrom, dateTo }: DatevSerializerInput): string {
  const lastDay = endOfMonth(new Date(`${dateFrom}T00:00:00Z`))
    .toISOString()
    .slice(0, 10);
  return dateFrom.endsWith('-01') && dateTo === lastDay
    ? `ACP ${dateFrom.slice(0, 7)}`
    : `ACP ${formatDatevYmd(dateFrom)}-${formatDatevYmd(dateTo)}`;
}

function buildAdminHeader(input: DatevSerializerInput): string[] {
  const fields = emptyAdminHeaderFields();
  const fiscalYearStart = isoFiscalYearStart(input).replaceAll('-', '');

  fields[0] = quoteDatevField('EXTF');
  fields[1] = String(DATEV_EXTF_VERSION);
  fields[2] = String(DATEV_DATA_CATEGORY);
  fields[3] = quoteDatevField(DATEV_FORMAT_NAME);
  fields[4] = String(DATEV_FORMAT_REVISION);
  fields[5] = formatDatevTimestampUtc(input.createdAt);
  fields[7] = quoteDatevField(DATEV_PRODUCER_ID);
  fields[10] = input.profile.advisorNumber ?? '';
  fields[11] = input.profile.clientNumber ?? '';
  fields[12] = fiscalYearStart;
  fields[13] = String(input.profile.accountLength ?? 4);
  fields[14] = formatDatevYmd(input.dateFrom);
  fields[15] = formatDatevYmd(input.dateTo);
  fields[16] = quoteDatevField(batchName(input));
  fields[18] = '1';
  fields[20] = DATEV_NOT_LOCKED;
  fields[21] = quoteDatevField('EUR');

  return fields;
}

function buildColumnHeaderRow(): string[] {
  return [...DATEV_BUCHUNGSSTAPEL_COLUMN_HEADERS];
}

/** AUT-4535: DATEV needs field 116 whenever field 115 is set, so both are written or neither. */
function writeSupplyPeriod(
  fields: string[],
  row: AccountingExportBookingRow,
): void {
  if (!row.supplyDate || !row.taxPeriodDate) {
    return;
  }
  fields[DATEV_DATA_COLUMN_INDEX.LEISTUNGSDATUM] = formatDatevDateDdMmYyyy(
    row.supplyDate,
  );
  fields[DATEV_DATA_COLUMN_INDEX.DATUM_ZUORD_STEUERPERIODE] =
    formatDatevDateDdMmYyyy(row.taxPeriodDate);
}

/**
 * AUT-4613: a supplier document posted in a later month than its date carries the posting day as the day of the
 * tax period; DATEV wants a date of supply with it, for which the document date stands.
 */
function writePostingPeriod(
  fields: string[],
  row: AccountingExportBookingRow,
): void {
  if (
    !row.postingDate ||
    row.postingDate.slice(0, 7) === row.documentDate.slice(0, 7)
  ) {
    return;
  }
  fields[DATEV_DATA_COLUMN_INDEX.LEISTUNGSDATUM] = formatDatevDateDdMmYyyy(
    row.documentDate,
  );
  fields[DATEV_DATA_COLUMN_INDEX.DATUM_ZUORD_STEUERPERIODE] =
    formatDatevDateDdMmYyyy(row.postingDate);
}

/**
 * The document date stays in the file. It has no year there, so DATEV reads it in the fiscal year of the batch: a
 * document dated before that year but posted in it (AUT-4613) is written with its posting day.
 */
function belegdatum(
  row: AccountingExportBookingRow,
  fiscalYearStart: string,
): string {
  return row.postingDate && row.documentDate < fiscalYearStart
    ? row.postingDate
    : row.documentDate;
}

function buildDataRow(
  row: AccountingExportBookingRow,
  withSupplyPeriod: boolean,
  fiscalYearStart: string,
): string[] {
  const fields = Array.from(
    { length: DATEV_BUCHUNGSSTAPEL_COLUMN_COUNT },
    () => '',
  );

  assertDatevEncodable(row.documentNumber);
  assertDatevEncodable(row.bookingText);
  if (row.buKey) {
    assertDatevEncodable(row.buKey);
  }

  fields[DATEV_DATA_COLUMN_INDEX.UMSATZ] = formatDatevMoney(row.gross);
  fields[DATEV_DATA_COLUMN_INDEX.SOLL_HABEN] = quoteDatevField(row.polarity);
  fields[DATEV_DATA_COLUMN_INDEX.KONTO] = row.debtorAccount;
  fields[DATEV_DATA_COLUMN_INDEX.GEGENKONTO] = row.revenueAccount;
  fields[DATEV_DATA_COLUMN_INDEX.BU_SCHLUESSEL] = quoteDatevField(
    row.buKey ?? '',
  );
  fields[DATEV_DATA_COLUMN_INDEX.BELEGDATUM] = formatDatevDateDdMm(
    belegdatum(row, fiscalYearStart),
  );
  fields[DATEV_DATA_COLUMN_INDEX.BELEGFELD_1] = quoteDatevField(
    toDatevBelegfeld1(row.documentNumber),
  );
  fields[DATEV_DATA_COLUMN_INDEX.BELEGFELD_2] = '';
  fields[DATEV_DATA_COLUMN_INDEX.BUCHUNGSTEXT] = quoteDatevField(
    row.bookingText,
  );
  fields[DATEV_DATA_COLUMN_INDEX.FESTSCHREIBUNG] = DATEV_NOT_LOCKED;
  if (withSupplyPeriod) {
    writeSupplyPeriod(fields, row);
    writePostingPeriod(fields, row);
  }

  return fields;
}

export function serializeDatevBuchungsstapel(
  input: DatevSerializerInput,
): DatevSerializerResult {
  const withSupplyPeriod = isDatevSupplyPeriodEnabled(
    input.profile.serializerParams,
  );
  const fiscalYearStart = isoFiscalYearStart(input);
  const lines = [
    joinDatevRow(buildAdminHeader(input)),
    joinDatevRow(buildColumnHeaderRow()),
    ...input.rows.map((row) =>
      joinDatevRow(buildDataRow(row, withSupplyPeriod, fiscalYearStart)),
    ),
  ];

  const csvText = `${lines.join('\r\n')}\r\n`;
  const bytes = encodeDatevCsv(csvText);
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  return {
    bytes,
    sha256,
    rowCount: input.rows.length,
    byteLength: bytes.length,
    csvText,
  };
}

export function buildAccountingExportFilename(input: {
  legalEntityId: string;
  dateFrom: string;
  dateTo: string;
  runId: string;
  legalEntityName?: string;
  sequence?: number;
}): string {
  if (hasReadableFilenameInput(input)) {
    return buildReadableExportFilename('DATEV', input);
  }
  return `EXTF_${input.legalEntityId}_${input.dateFrom}_${input.dateTo}_${input.runId}.csv`;
}
