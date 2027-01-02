import { describe, expect, it } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { WarrantyClaimStatus } from '@prisma/client';
import {
  WARRANTY_CLAIM_MAX_DOCUMENT_TOTAL_BYTES,
  WARRANTY_CLAIM_MAX_DOCUMENTS,
  assertClaimAcceptsDocuments,
  assertClaimDocumentLimits,
  claimDocumentFileName,
  isClaimDocumentRemovable,
  zipEntryNames,
} from './warranty-claim-document.rules.js';

const submittedAt = new Date('2026-05-10T10:00:00Z');
const before = new Date('2026-05-09T10:00:00Z');
const after = new Date('2026-05-11T10:00:00Z');

function codeOf(run: () => void): string | undefined {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ConflictException);
    return ((error as ConflictException).getResponse() as { code: string })
      .code;
  }
  return undefined;
}

describe('warranty claim document rules', () => {
  it.each([
    WarrantyClaimStatus.DRAFT,
    WarrantyClaimStatus.SUBMITTED_EXTERNALLY,
    WarrantyClaimStatus.APPROVED,
    WarrantyClaimStatus.REJECTED,
  ])('takes files in status %s', (status) => {
    expect(
      codeOf(() =>
        assertClaimAcceptsDocuments({ status, submitted_at: submittedAt }),
      ),
    ).toBeUndefined();
  });

  it('takes no files once the claim is closed', () => {
    const claim = {
      status: WarrantyClaimStatus.CLOSED,
      submitted_at: submittedAt,
    };

    expect(codeOf(() => assertClaimAcceptsDocuments(claim))).toBe(
      'WARRANTY_CLAIM_CLOSED',
    );
    expect(isClaimDocumentRemovable(claim, after)).toBe(false);
  });

  it('lets a draft remove every file', () => {
    const claim = { status: WarrantyClaimStatus.DRAFT, submitted_at: null };
    expect(isClaimDocumentRemovable(claim, before)).toBe(true);
  });

  it('keeps what was submitted and releases what came later', () => {
    const claim = {
      status: WarrantyClaimStatus.SUBMITTED_EXTERNALLY,
      submitted_at: submittedAt,
    };

    expect(isClaimDocumentRemovable(claim, before)).toBe(false);
    expect(isClaimDocumentRemovable(claim, submittedAt)).toBe(false);
    expect(isClaimDocumentRemovable(claim, after)).toBe(true);
  });

  it('refuses one file more than the limit', () => {
    const rows = Array.from(
      { length: WARRANTY_CLAIM_MAX_DOCUMENTS - 1 },
      () => ({
        size_bytes: 1,
      }),
    );

    expect(codeOf(() => assertClaimDocumentLimits(rows, 1))).toBeUndefined();
    expect(
      codeOf(() => assertClaimDocumentLimits([...rows, { size_bytes: 1 }], 1)),
    ).toBe('WARRANTY_CLAIM_DOCUMENT_LIMIT');
  });

  it('refuses a total above the size limit', () => {
    const rows = [{ size_bytes: WARRANTY_CLAIM_MAX_DOCUMENT_TOTAL_BYTES - 10 }];

    expect(codeOf(() => assertClaimDocumentLimits(rows, 10))).toBeUndefined();
    expect(codeOf(() => assertClaimDocumentLimits(rows, 11))).toBe(
      'WARRANTY_CLAIM_DOCUMENT_LIMIT',
    );
  });

  it('gives ZIP entries plain, folder-free and distinct names', () => {
    expect(
      zipEntryNames([
        'Prüfprotokoll Öl.pdf',
        '../../etc/passwd',
        'foto.jpg',
        'Foto.jpg',
        'résumé.pdf',
        '…',
      ]),
    ).toEqual([
      'Pruefprotokoll Oel.pdf',
      '_.._etc_passwd',
      'foto.jpg',
      'Foto (2).jpg',
      'resume.pdf',
      'file',
    ]);
  });
});

describe('claimDocumentFileName', () => {
  it.each([
    ['Gutachten Müller.pdf', 'pdf', 'Gutachten Müller.pdf'],
    ['Scan.JPEG', 'jpg', 'Scan.JPEG'],
    ['bericht.bat', 'pdf', 'bericht.bat.pdf'],
    ['scan.pdf', 'jpg', 'scan.pdf.jpg'],
    ['foto.jfif', 'jpg', 'foto.jpg'],
    ['IMG', 'jpg', 'IMG.jpg'],
  ] as const)('names %s as a %s file', (name, extension, expected) => {
    expect(claimDocumentFileName(name, extension)).toBe(expected);
  });

  it('keeps the extension of a name that was cut', () => {
    const cut = claimDocumentFileName('a'.repeat(120), 'pdf');

    expect(cut).toHaveLength(120);
    expect(cut.endsWith('.pdf')).toBe(true);
  });
});
