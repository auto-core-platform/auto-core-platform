import { describe, expect, it } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { UpdateWarrantyClaimDto } from './dto/warranty-claim.dto.js';
import type { WarrantyClaimRow } from './warranty-claim.mapper.js';
import { assertWarrantyClaimNotStale } from './warranty-claim.stale.js';

const row = {
  status: 'DRAFT',
  type: 'GARANTIE',
  complaint: 'Kupplung rutscht',
  cause_correction: null,
  claimed_amount_net: new Prisma.Decimal('250'),
  lines: [
    { workshop_task_line_item_id: 'a' },
    { workshop_task_line_item_id: 'b' },
  ],
  claim_data: { mileage: '1000' },
  causing_part_line_item_id: 'b',
  main_labour_line_item_id: null,
  approved_amount_net: null,
  difference_bearer: null,
  external_reference: null,
  decision_date: new Date('2026-10-10T00:00:00.000Z'),
  decision_note: null,
  submit_by_date: new Date('2026-10-20T00:00:00.000Z'),
  follow_up_date: null,
} as unknown as WarrantyClaimRow;

function save(dto: UpdateWarrantyClaimDto): () => void {
  return () => assertWarrantyClaimNotStale(row, dto);
}

describe('assertWarrantyClaimNotStale (AUT-4236)', () => {
  it('refuses a text that was written over another one', () => {
    expect(
      save({ complaint: 'Mein Text', base: { complaint: 'Alter Text' } }),
    ).toThrow(ConflictException);
  });

  it('answers with the stale code', () => {
    try {
      save({ complaint: 'Mein', base: { complaint: 'Alt' } })();
      throw new Error('expected a conflict');
    } catch (error) {
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'WARRANTY_CLAIM_STALE',
      });
    }
  });

  it.each<[string, UpdateWarrantyClaimDto]>([
    [
      'a text',
      { complaint: 'neu', base: { complaint: '  Kupplung rutscht ' } },
    ],
    ['an amount', { claimedAmountNet: 300, base: { claimedAmountNet: 250 } }],
    [
      'lines in another order',
      { lineItemIds: ['a'], base: { lineItemIds: ['b', 'a'] } },
    ],
    [
      'brand values',
      { data: { mileage: '2' }, base: { data: { mileage: '1000' } } },
    ],
    ['a date', { decisionDate: null, base: { decisionDate: '2026-10-10' } }],
    // AUT-4231: the deadline days of another advisor are not written over.
    [
      'a submit-by day',
      { submitByDate: null, base: { submitByDate: '2026-10-20' } },
    ],
    ['an empty field', { decisionNote: 'x', base: { decisionNote: null } }],
    [
      'a repeated save',
      { complaint: 'Kupplung rutscht', base: { complaint: 'a' } },
    ],
    ['a save without a base', { complaint: 'neu' }],
    ['a field without a base', { complaint: 'neu', base: {} }],
    ['an unwritten field of a plain save', { base: { complaint: 'alt' } }],
    [
      'a status change on the values that are stored',
      {
        status: 'SUBMITTED_EXTERNALLY',
        base: { status: 'DRAFT', complaint: 'Kupplung rutscht' },
      },
    ],
    [
      'a repeated status change',
      { status: 'DRAFT', base: { status: 'CLOSED' } },
    ],
  ])('accepts %s', (_name, dto) => {
    expect(save(dto)).not.toThrow();
  });

  it.each<[string, UpdateWarrantyClaimDto]>([
    [
      'save on a claim that moved on',
      { complaint: 'x', base: { status: 'SUBMITTED_EXTERNALLY' } },
    ],
    [
      'status change on a text that changed',
      { status: 'SUBMITTED_EXTERNALLY', base: { complaint: 'alt' } },
    ],
    ['type', { type: 'KULANZ', base: { type: 'GEWAEHRLEISTUNG' } }],
    ['cause', { causeCorrection: 'x', base: { causeCorrection: 'y' } }],
    ['amount', { claimedAmountNet: 300, base: { claimedAmountNet: 200 } }],
    ['lines', { lineItemIds: [], base: { lineItemIds: ['a'] } }],
    ['brand values', { data: {}, base: { data: { mileage: '1' } } }],
    [
      'causing part',
      { causingPartLineItemId: null, base: { causingPartLineItemId: 'a' } },
    ],
    [
      'labour line',
      { mainLabourLineItemId: 'a', base: { mainLabourLineItemId: 'b' } },
    ],
    ['promised', { approvedAmountNet: 5, base: { approvedAmountNet: 4 } }],
    [
      'bearer',
      { differenceBearer: 'CUSTOMER', base: { differenceBearer: 'INTERNAL' } },
    ],
    ['reference', { externalReference: 'x', base: { externalReference: 'y' } }],
    [
      'date',
      { decisionDate: '2026-10-12', base: { decisionDate: '2026-10-11' } },
    ],
    ['note', { decisionNote: 'x', base: { decisionNote: 'y' } }],
    [
      'submit-by day (AUT-4231)',
      { submitByDate: '2026-10-22', base: { submitByDate: '2026-10-21' } },
    ],
    [
      'follow-up day (AUT-4231)',
      { followUpDate: '2026-10-22', base: { followUpDate: '2026-10-21' } },
    ],
  ])('refuses a stale %s', (_name, dto) => {
    expect(save(dto)).toThrow(ConflictException);
  });
});
