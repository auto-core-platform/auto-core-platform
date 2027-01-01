import { ConflictException } from '@nestjs/common';
import { WarrantyClaimStatus } from '@prisma/client';
import { WARRANTY_CLAIM_ERROR_CODES } from './warranty-claim.rules.js';

/** Both limits keep "download all" small enough to build in memory. */
export const WARRANTY_CLAIM_MAX_DOCUMENTS = 50;
export const WARRANTY_CLAIM_MAX_DOCUMENT_TOTAL_BYTES = 100 * 1024 * 1024;

type ClaimState = { status: WarrantyClaimStatus; submitted_at: Date | null };

/** Files can be added after submission (the manufacturer's answer), but not to a closed claim. */
export function assertClaimAcceptsDocuments(claim: ClaimState): void {
  if (claim.status === WarrantyClaimStatus.CLOSED) {
    throw new ConflictException({
      code: WARRANTY_CLAIM_ERROR_CODES.CLOSED,
      message: 'A closed warranty claim is read-only.',
    });
  }
}

/** What was there when the claim was submitted stays; later files can still be removed until it is closed. */
export function isClaimDocumentRemovable(
  claim: ClaimState,
  addedAt: Date,
): boolean {
  if (claim.status === WarrantyClaimStatus.CLOSED) return false;
  if (claim.status === WarrantyClaimStatus.DRAFT) return true;
  return claim.submitted_at === null || addedAt > claim.submitted_at;
}

export function assertClaimDocumentLimits(
  existing: ReadonlyArray<{ size_bytes: number }>,
  addedBytes: number,
): void {
  const total = existing.reduce((sum, row) => sum + row.size_bytes, addedBytes);
  if (
    existing.length >= WARRANTY_CLAIM_MAX_DOCUMENTS ||
    total > WARRANTY_CLAIM_MAX_DOCUMENT_TOTAL_BYTES
  ) {
    throw new ConflictException({
      code: WARRANTY_CLAIM_ERROR_CODES.DOCUMENT_LIMIT,
      message: 'A claim holds at most 50 files and 100 MB.',
    });
  }
}

const TRANSLITERATIONS: Readonly<Record<string, string>> = {
  ä: 'ae',
  ö: 'oe',
  ü: 'ue',
  Ä: 'Ae',
  Ö: 'Oe',
  Ü: 'Ue',
  ß: 'ss',
};

/**
 * File names inside the ZIP: plain ASCII, so every unpacker shows them the same, no folders, and no two alike.
 */
export function zipEntryNames(fileNames: readonly string[]): string[] {
  const used = new Set<string>();
  return fileNames.map((fileName) => {
    const safe =
      fileName
        .normalize('NFC')
        .replace(/[äöüÄÖÜß]/g, (letter) => TRANSLITERATIONS[letter])
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9._ ()-]+/g, '_')
        .replace(/^\.+/, '') || 'file';
    const dot = safe.lastIndexOf('.');
    const stem = dot > 0 ? safe.slice(0, dot) : safe;
    const extension = dot > 0 ? safe.slice(dot) : '';
    let name = safe;
    for (let copy = 2; used.has(name.toLowerCase()); copy += 1) {
      name = `${stem} (${copy})${extension}`;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

const STORED_EXTENSION = { pdf: /\.pdf$/i, jpg: /\.jpe?g$/i };

/** The name ends in the type found in the bytes, so a download never gets another extension. */
export function claimDocumentFileName(
  name: string,
  extension: 'pdf' | 'jpg',
): string {
  if (STORED_EXTENSION[extension].test(name)) return name;
  const stem = extension === 'jpg' ? name.replace(/\.jfif$/i, '') : name;
  return `${stem.slice(0, 120 - extension.length - 1)}.${extension}`;
}
