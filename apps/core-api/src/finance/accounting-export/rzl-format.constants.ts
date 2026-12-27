import type { RzlSteuercodes } from '../accounting-profile/accounting-profile.serializer-params.js';
import {
  DATEV_MAX_CSV_BYTES,
  DATEV_MAX_DOCUMENTS_PER_RUN,
} from './datev-format.constants.js';

/**
 * Booking import columns of the official RZL FIBU Euro-Version, in order: handbook
 * "Datenimport" (August 2026), chapter 2.2.1. The file has no header row.
 */
export const RZL_FIBU_EURO_PUBLIC_FIELD_NAMES = [
  'Kontonummer',
  'Gegenkonto',
  'OP-Nummer',
  'Beleg-Datum',
  'Valuta-Datum',
  'Waehrung',
  'Sollbetrag',
  'Habenbetrag',
  'Steuerbetrag',
  'Fremdwaehrung',
  'Fremdwaehrung-Sollbetrag',
  'Fremdwaehrung-Habenbetrag',
  'Kostenstelle',
  'Belegkreis',
  'Belegnummer',
  'USt-Land',
  'USt-Schluessel',
  'USt-Code',
  'USt-Sondercode',
  'Buchungsart',
  'Abweichende Zahlungsfrist',
  'Abweichende Skontofrist',
  'Abw. Skontoprozentsatz',
  'Buchungstext',
  'Buchungstext 2. Zeile',
  'UID-Nummer',
  'Dienstleistungsnummer',
  'Dienstleistungsland',
  'Dienstleistungsexport',
  'DMS-Schluessel',
  'Kostentraeger',
  'Fremdbelegnummer',
  'Wert 1',
  'Wert 2',
  'Mahnsperre',
  'Zahlungsreferenz',
  'Belegpfad',
  'Reserviert',
  'OSS-Korrekturzeitraum',
  'OSS-Korrekturart',
  'DMS-GUID',
] as const;

export type RzlColumn = (typeof RZL_FIBU_EURO_PUBLIC_FIELD_NAMES)[number];

export const RZL_FIELD_SEPARATOR = ';';
export const RZL_LINE_BREAK = '\r\n';

export const RZL_CURRENCY = 'EUR';
/** USt-Land of Austria (handbook 2.2.2 and appendix I). */
export const RZL_UST_LAND_AT = '1';
export const RZL_UST_CODE_INPUT_TAX = '1';
export const RZL_UST_CODE_OUTPUT_TAX = '2';
/** Sondercode of a payment that settles an open item (handbook example 12). */
export const RZL_SONDERCODE_PAYMENT = '99';
/** Sondercode of a sale where the tax liability passes to the buyer; USt-Schluessel 01 only. */
export const RZL_SONDERCODE_REVERSE_CHARGE = '14';

/** Buchungsart (handbook 2.2.2). */
export const RZL_BUCHUNGSART = {
  WITH_COUNTER_LINE: '1',
  SPLIT_COUNTER_LINE: '3',
  SPLIT_TOTAL_LINE: '4',
} as const;

export const RZL_MAX_BELEGNUMMER_LENGTH = 15;
export const RZL_MAX_OP_NUMBER_LENGTH = 16;
export const RZL_MAX_TEXT_LINE_LENGTH = 40;
/** Konto and Gegenkonto are 9 digits at most; 0 is not an account. */
export const RZL_ACCOUNT_PATTERN = /^[1-9]\d{0,8}$/;
export const RZL_UST_KEY_PATTERN = /^\d{1,2}$/;
export const RZL_UID_PATTERN = /^[A-Z0-9]{4,14}$/;

export type RzlSteuercodeKey = keyof RzlSteuercodes;

/**
 * Standard Austrian VAT rates with a configurable RZL Steuercode. Zero-rate and
 * any other rate have no entry and block the export (see
 * accounting-export-allocation-rules.ts).
 */
export const RZL_STEUERCODE_KEY_BY_TAX_RATE: ReadonlyMap<
  string,
  RzlSteuercodeKey
> = new Map([
  ['20.00', 'vat20'],
  ['13.00', 'vat13'],
  ['10.00', 'vat10'],
]);

/** Same bounds as DATEV: 10,000 documents and 20 MiB encoded CSV per run. */
export const RZL_MAX_DOCUMENTS_PER_RUN = DATEV_MAX_DOCUMENTS_PER_RUN;
export const RZL_MAX_CSV_BYTES = DATEV_MAX_CSV_BYTES;
