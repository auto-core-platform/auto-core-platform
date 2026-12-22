import { TyreRimType, TyreSeason, TyreSetStatus } from '@prisma/client';
import { parseGermanNumber } from './number-parse.util.js';

/**
 * Readers for the values German exports carry (AUT-3481). Each one also keeps
 * accepting the program code, so canonical files are read as before.
 */

/** "1.200" or "12.500": dots that only group thousands. */
const THOUSANDS_ONLY = /^[1-9]\d{0,2}(\.\d{3})+$/;

/** Non-negative amount with at most 2 decimals ("12,50", "1.234,56", "1.200", "12.50"), or null. */
export function parseImportAmount(raw: string): number | null {
  const text = raw.trim();
  if (THOUSANDS_ONLY.test(text)) return Number(text.replace(/\./g, ''));
  if (/^[+-]/.test(text) || /[.,]\d{3,}$/.test(text)) return null;
  return parseGermanNumber(text);
}

/** `TT.MM.JJJJ` becomes `JJJJ-MM-TT`; anything else is returned unchanged for the day check. */
export function toIsoDayText(raw: string): string {
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(raw);
  if (!match) return raw;
  return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
}

function lookup(aliases: Record<string, string>, raw: string): string | null {
  const key = raw.trim().toLowerCase();
  return Object.hasOwn(aliases, key) ? aliases[key] : null;
}

const COUNTRY_ALIASES: Record<string, string> = {
  österreich: 'AT',
  oesterreich: 'AT',
  austria: 'AT',
  deutschland: 'DE',
  germany: 'DE',
  schweiz: 'CH',
  switzerland: 'CH',
  liechtenstein: 'LI',
  italien: 'IT',
  italy: 'IT',
  frankreich: 'FR',
  france: 'FR',
  niederlande: 'NL',
  netherlands: 'NL',
  belgien: 'BE',
  belgium: 'BE',
  luxemburg: 'LU',
  luxembourg: 'LU',
  dänemark: 'DK',
  denmark: 'DK',
  polen: 'PL',
  poland: 'PL',
  tschechien: 'CZ',
  czechia: 'CZ',
  slowakei: 'SK',
  slovakia: 'SK',
  slowenien: 'SI',
  slovenia: 'SI',
  ungarn: 'HU',
  hungary: 'HU',
  kroatien: 'HR',
  croatia: 'HR',
  spanien: 'ES',
  spain: 'ES',
};

/** ISO code for a country written as a German or English word; other input stays as it is. */
export function normalizeImportCountry(raw: string): string {
  return lookup(COUNTRY_ALIASES, raw) ?? raw;
}

const UNIT_ALIASES: Record<string, string> = {
  stk: 'pcs',
  'stk.': 'pcs',
  stück: 'pcs',
  stueck: 'pcs',
  stck: 'pcs',
  st: 'pcs',
  'st.': 'pcs',
  pc: 'pcs',
  pcs: 'pcs',
  piece: 'pcs',
  pieces: 'pcs',
  l: 'l',
  ltr: 'l',
  liter: 'l',
  m: 'm',
  meter: 'm',
  kg: 'kg',
  kilo: 'kg',
  kilogramm: 'kg',
  set: 'set',
  satz: 'set',
  garnitur: 'set',
};

/** Catalog unit code for a German unit word; other input stays as it is. */
export function normalizeImportUnit(raw: string): string {
  return lookup(UNIT_ALIASES, raw) ?? raw;
}

const SEASON_ALIASES: Record<string, TyreSeason> = {
  sommer: TyreSeason.SUMMER,
  summer: TyreSeason.SUMMER,
  winter: TyreSeason.WINTER,
  ganzjahr: TyreSeason.ALL_SEASON,
  ganzjahres: TyreSeason.ALL_SEASON,
  allwetter: TyreSeason.ALL_SEASON,
  all_season: TyreSeason.ALL_SEASON,
};

const RIM_ALIASES: Record<string, TyreRimType> = {
  alu: TyreRimType.ALLOY,
  alufelge: TyreRimType.ALLOY,
  leichtmetall: TyreRimType.ALLOY,
  alloy: TyreRimType.ALLOY,
  stahl: TyreRimType.STEEL,
  stahlfelge: TyreRimType.STEEL,
  steel: TyreRimType.STEEL,
  ohne: TyreRimType.NONE,
  'ohne felge': TyreRimType.NONE,
  keine: TyreRimType.NONE,
  none: TyreRimType.NONE,
};

const STATUS_ALIASES: Record<string, TyreSetStatus> = {
  eingelagert: TyreSetStatus.IN_STORAGE,
  in_storage: TyreSetStatus.IN_STORAGE,
  montiert: TyreSetStatus.ON_VEHICLE,
  'am fahrzeug': TyreSetStatus.ON_VEHICLE,
  on_vehicle: TyreSetStatus.ON_VEHICLE,
  ausgegeben: TyreSetStatus.RETURNED,
  zurückgegeben: TyreSetStatus.RETURNED,
  returned: TyreSetStatus.RETURNED,
  entsorgt: TyreSetStatus.DISPOSED,
  disposed: TyreSetStatus.DISPOSED,
};

export const normalizeImportSeason = (raw: string): string =>
  lookup(SEASON_ALIASES, raw) ?? raw;
export const normalizeImportRimType = (raw: string): string =>
  lookup(RIM_ALIASES, raw) ?? raw;
export const normalizeImportTyreStatus = (raw: string): string =>
  lookup(STATUS_ALIASES, raw) ?? raw;
