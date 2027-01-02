import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../common/validation.pipe.js';
import { FileBankSupplierBonusDocumentDto } from './bank-matching.dto.js';

/** AUT-2925: the multipart fields arrive as strings. */
describe('FileBankSupplierBonusDocumentDto', () => {
  const pipe = createGlobalValidationPipe();
  const body = (lines: unknown) => ({
    expectedVersion: '3',
    vendorId: '00000000-0000-4000-8000-000000000001',
    creditNumber: 'Q4',
    creditDate: '2026-12-19',
    lines: JSON.stringify(lines),
    creditNoteIds: '[]',
  });
  const parse = (lines: unknown) =>
    pipe.transform(body(lines), {
      type: 'body',
      metatype: FileBankSupplierBonusDocumentDto,
    }) as Promise<FileBankSupplierBonusDocumentDto>;

  it('reads the version and the lines from their string fields', async () => {
    const dto = await parse([
      { amount: 600, taxRate: 20 },
      { amount: 350, taxRate: 10 },
    ]);

    expect(dto.expectedVersion).toBe(3);
    expect(dto.creditNoteIds).toEqual([]);
    expect(dto.lines).toMatchObject([
      { amount: 600, taxRate: 20 },
      { amount: 350, taxRate: 10 },
    ]);
  });

  it.each([
    ['no line', []],
    [
      'a repeated rate',
      [
        { amount: 1, taxRate: 20 },
        { amount: 2, taxRate: 20 },
      ],
    ],
    ['an amount of zero', [{ amount: 0, taxRate: 20 }]],
  ])('refuses %s', async (_name, lines) => {
    await expect(parse(lines)).rejects.toBeInstanceOf(BadRequestException);
  });
});
