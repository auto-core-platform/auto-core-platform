import { Prisma } from '@prisma/client';
import { isRzlProfileCode } from '../accounting-profile/accounting-profile.codes.js';
import { isBmdProfileCode } from '../accounting-profile/bmd-profile.codes.js';
import {
  BMD_MTF_PUBLIC_FIELD_NAMES,
  type BmdMtfPublicFieldName,
} from './bmd-format.constants.js';
import { toDatevBelegfeld1 } from './datev-belegfeld.js';
import { decodeDatevCsv } from './datev-csv.util.js';
import { DATEV_DATA_COLUMN_INDEX as COLUMN } from './datev-format.constants.js';
import {
  RZL_BUCHUNGSART,
  RZL_FIBU_EURO_PUBLIC_FIELD_NAMES,
  RZL_MAX_BELEGNUMMER_LENGTH,
  type RzlColumn,
} from './rzl-format.constants.js';

export type ExportFileFormat = 'DATEV' | 'RZL' | 'BMD';

/** One booking as a stored file holds it (AUT-4888). Amounts are positive with a decimal point. */
export type WrittenRow = {
  /** The document number in the form of the format, see `numberInFile`. */
  number: string;
  text: string;
  /** Side of `account`. */
  side: 'S' | 'H';
  gross: string;
  account: string;
  counterAccount: string;
  /** DATEV BU-Schlüssel, RZL USt-Schlüssel or BMD Steuercode; empty when the file has none. */
  taxKey: string;
  /** Only the RZL file names the tax amount. */
  tax?: string;
};

export function exportFileFormat(profileCode: string | null): ExportFileFormat {
  if (isBmdProfileCode(profileCode)) return 'BMD';
  return isRzlProfileCode(profileCode) ? 'RZL' : 'DATEV';
}

/** How the format writes a document number. */
export function numberInFile(format: ExportFileFormat, number: string): string {
  if (format === 'DATEV') return toDatevBelegfeld1(number);
  return format === 'RZL' ? number.slice(-RZL_MAX_BELEGNUMMER_LENGTH) : number;
}

const unquote = (field: string) => field.replace(/^"|"$/g, '');
const money = (field: string) => field.replace(',', '.').replace('-', '');
const sideOf = (field: string) => (field === 'S' ? 'S' : 'H');

/** All three formats are Windows-1252 (or its ASCII part) with CRLF and a semicolon that no text contains. */
const recordsOf = (bytes: Uint8Array): string[][] =>
  decodeDatevCsv(Buffer.from(bytes))
    .split('\r\n')
    .filter((record) => record !== '')
    .map((record) => record.split(';').map(unquote));

const DATEV_HEADER_LINES = 2;

function readDatevRows(bytes: Uint8Array): WrittenRow[] {
  return recordsOf(bytes)
    .slice(DATEV_HEADER_LINES)
    .map((fields) => {
      const column = (name: keyof typeof COLUMN) => fields[COLUMN[name]] ?? '';
      return {
        number: column('BELEGFELD_1'),
        text: column('BUCHUNGSTEXT'),
        side: sideOf(column('SOLL_HABEN')),
        gross: money(column('UMSATZ')),
        account: column('KONTO'),
        counterAccount: column('GEGENKONTO'),
        taxKey: column('BU_SCHLUESSEL'),
      };
    });
}

const decimal = (amount: string) => new Prisma.Decimal(amount || 0);

/**
 * An RZL booking is one line on the customer or supplier and one per counter account. The counter lines name both
 * accounts, the net amount and the tax, so they alone are read.
 */
function readRzlRows(bytes: Uint8Array): WrittenRow[] {
  const column = (fields: string[], name: RzlColumn) =>
    fields[RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.indexOf(name)] ?? '';
  let isCounterLine = false;
  return recordsOf(bytes).flatMap((fields) => {
    const kind = column(fields, 'Buchungsart');
    if (kind === RZL_BUCHUNGSART.WITH_COUNTER_LINE) {
      isCounterLine = !isCounterLine;
      if (isCounterLine) return [];
    } else if (kind !== RZL_BUCHUNGSART.SPLIT_COUNTER_LINE) return [];
    const debit = money(column(fields, 'Sollbetrag'));
    const credit = money(column(fields, 'Habenbetrag'));
    const tax = money(column(fields, 'Steuerbetrag'));
    const isDebit = decimal(debit).gt(0);
    const net = isDebit ? debit : credit;
    return [
      {
        number: column(fields, 'Belegnummer'),
        text:
          column(fields, 'Buchungstext') +
          column(fields, 'Buchungstext 2. Zeile'),
        side: isDebit ? ('H' as const) : ('S' as const),
        gross: decimal(net).add(decimal(tax)).toFixed(2),
        account: column(fields, 'Gegenkonto'),
        counterAccount: column(fields, 'Kontonummer'),
        taxKey: column(fields, 'USt-Schluessel'),
        tax,
      },
    ];
  });
}

function readBmdRows(bytes: Uint8Array): WrittenRow[] {
  const column = (fields: string[], name: BmdMtfPublicFieldName) =>
    fields[BMD_MTF_PUBLIC_FIELD_NAMES.indexOf(name)] ?? '';
  return recordsOf(bytes).map((fields) => ({
    number: column(fields, 'Belegnummer'),
    text: column(fields, 'Text'),
    side: sideOf(column(fields, 'Sollhabenkennzeichen')),
    gross: money(column(fields, 'Betrag')),
    account: column(fields, 'Konto'),
    counterAccount: column(fields, 'Gegenkonto'),
    taxKey: column(fields, 'Steuercode'),
  }));
}

const READERS: Record<ExportFileFormat, (bytes: Uint8Array) => WrittenRow[]> = {
  DATEV: readDatevRows,
  RZL: readRzlRows,
  BMD: readBmdRows,
};

export const readWrittenRows = (
  format: ExportFileFormat,
  bytes: Uint8Array,
): WrittenRow[] => READERS[format](bytes);
