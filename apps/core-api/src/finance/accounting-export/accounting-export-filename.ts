import type { AccountingExportFilenameInput } from './accounting-export-serializer.types.js';

const MAX_COMPANY_LENGTH = 40;

const UMLAUTS: Record<string, string> = {
  ä: 'ae',
  ö: 'oe',
  ü: 'ue',
  Ä: 'Ae',
  Ö: 'Oe',
  Ü: 'Ue',
  ß: 'ss',
};

/** File-name-safe company name: umlauts transliterated, other characters collapsed to "-". */
export function sanitizeCompanyForFilename(name: string): string {
  const cleaned = name
    .replace(/[äöüÄÖÜß]/g, (char) => UMLAUTS[char])
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_COMPANY_LENGTH)
    .replace(/-+$/g, '');
  return cleaned || 'Firma';
}

/** `<Profil>_<Firma>_<JJJJ-MM>_<laufende Nr>.csv` (AUT-2596). */
export function buildReadableExportFilename(
  prefix: string,
  input: AccountingExportFilenameInput & {
    legalEntityName: string;
    sequence: number;
  },
): string {
  return `${prefix}_${sanitizeCompanyForFilename(input.legalEntityName)}_${input.dateFrom.slice(0, 7)}_${String(input.sequence).padStart(4, '0')}.csv`;
}

export function hasReadableFilenameInput(
  input: AccountingExportFilenameInput,
): input is AccountingExportFilenameInput & {
  legalEntityName: string;
  sequence: number;
} {
  return input.legalEntityName !== undefined && input.sequence !== undefined;
}
