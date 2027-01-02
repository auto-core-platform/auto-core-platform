import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { buildReturnDocument, returnText } from './supplier-return.document.js';
import type { ReturnRow } from './supplier-return.loader.js';

const d = (value: number) => new Prisma.Decimal(value);

const returnRow = (shipped = 0) =>
  ({
    tenant_id: 'tenant-1',
    return_number: 'RS-2026-0007',
    approval_number: 'RMA-77',
    vendor: { name: 'Parts vendor' },
    lines: [
      {
        part_number: 'BP-1000',
        description: 'Brake pads',
        reason: 'DAMAGED',
        quantity: d(5),
        approved_quantity: d(3),
        shipped_quantity: d(shipped),
        restocked_quantity: d(0),
        scrapped_quantity: d(0),
        refused_quantity: d(0),
      },
    ],
  }) as unknown as ReturnRow;

describe('supplier return slip (AUT-3298)', () => {
  it('names number, part, quantity, reason and approval', () => {
    const { subject, text } = returnText(returnRow(), 'Workshop', 'de');

    expect(subject).toBe('Rücksendung RS-2026-0007');
    expect(text).toContain('Freigabenummer: RMA-77');
    expect(text).toContain('- BP-1000 Brake pads: Menge 3, Grund: beschädigt');
  });

  it('shows what was in the parcel once it left', () => {
    expect(returnText(returnRow(2), 'Workshop', 'en').text).toContain(
      '- BP-1000 Brake pads: Quantity 2, Reason: damaged',
    );
  });

  it('names the return address of the supplier, if one is stored (AUT-3723)', () => {
    const row = returnRow();
    row.vendor.extra_addresses = [
      { kind: 'PICKUP', street: 'Yard 2' },
      { kind: 'RETURN', street: 'Dock 3', zip: '4020', city: 'Linz' },
    ];

    const { text } = returnText(row, 'Workshop', 'de');

    expect(text).toContain('Retourenadresse: Dock 3, 4020 Linz');
    expect(text).not.toContain('Yard 2');
    expect(returnText(returnRow(), 'Workshop', 'de').text).not.toContain(
      'Retourenadresse',
    );
  });

  it('puts the same words on the PDF', () => {
    const document = buildReturnDocument(returnRow(), 'Workshop', 'de');

    expect(JSON.stringify(document)).toContain('RS-2026-0007');
    expect(JSON.stringify(document)).toContain('Menge 3, Grund: beschädigt');
  });
});
