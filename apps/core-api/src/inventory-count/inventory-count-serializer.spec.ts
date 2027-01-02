import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { serializeInventoryCount } from './inventory-count-serializer.js';
import type { InventoryCountWithLines } from './inventory-count-serializer.js';

const TENANT = 'tenant-a';

function build(user: {
  firstName: string | null;
  lastName: string | null;
  employees: { tenant_id: string; name: string }[];
}): InventoryCountWithLines {
  const actor = { ...user, email: 'grok-bot@auto.core.at' };
  return {
    id: 'count-1',
    tenant_id: TENANT,
    status: 'COUNTING',
    blind_count: false,
    effective_date: new Date('2026-01-01T00:00:00Z'),
    createdAt: new Date('2026-01-01T00:00:00Z'),
    item_ids: [],
    finished_counter_ids: [],
    created_by: actor,
    opened_by: null,
    completed_by: null,
    posted_by: null,
    cancelled_by: null,
    lines: [
      {
        id: 'line-1',
        catalog_item_id: 'item-1',
        location_id: 'loc-1',
        catalog_item: {
          sku: 'SKU-1',
          name: 'Item',
          unit: 'l',
          ean: '4009026100071',
          oem_normalized: ['04E115561T'],
        },
        location: { code: 'A-1' },
        expected_qty_snapshot: new Prisma.Decimal(3),
        counted_qty: null,
        entries: [
          {
            id: 'entry-1',
            quantity: new Prisma.Decimal(3),
            counted_at: new Date('2026-01-01T10:00:00Z'),
            createdAt: new Date('2026-01-01T10:00:00Z'),
            counted_by_user_id: 'user-1',
            counted_by: actor,
            installation_id: null,
            ledger_seq_at_count: BigInt(1),
          },
        ],
      },
    ],
  } as unknown as InventoryCountWithLines;
}

function names(user: Parameters<typeof build>[0]) {
  const dto = serializeInventoryCount(build(user), undefined, undefined);
  return {
    entry: dto.lines[0].entries[0].countedByUserName,
    created: dto.createdByName,
  };
}

describe('serializeInventoryCount user labels (AUT-2131)', () => {
  it('prefers the linked employee name of the count tenant', () => {
    expect(
      names({
        firstName: 'Max',
        lastName: 'Muster',
        employees: [
          { tenant_id: 'other', name: 'Fremd' },
          { tenant_id: TENANT, name: 'Grok Bot QA' },
        ],
      }),
    ).toEqual({ entry: 'Grok Bot QA', created: 'Grok Bot QA' });
  });

  it('falls back to first/last name when no employee of the tenant is linked', () => {
    expect(
      names({
        firstName: 'Max',
        lastName: 'Muster',
        employees: [{ tenant_id: 'other', name: 'Fremd' }],
      }).entry,
    ).toBe('Max Muster');
  });

  it('never shows the email when there is no name at all (AUT-2558)', () => {
    expect(
      names({ firstName: null, lastName: null, employees: [] }).entry,
    ).toBeNull();
  });

  it('serializes movedBetweenCountAndEntry when non-zero and hides state on blind counts (AUT-3156)', () => {
    const count = build({ firstName: 'Max', lastName: 'Muster', employees: [] });
    const state = new Map([
      [
        'line-1',
        {
          onHandAtCount: new Prisma.Decimal(48),
          difference: new Prisma.Decimal(0),
          movedBetweenCountAndEntry: new Prisma.Decimal(-1),
        },
      ],
    ]);

    const openDto = serializeInventoryCount(count, undefined, state);
    expect(openDto.lines[0]).toMatchObject({
      onHandAtCount: '48',
      bookingDifference: '0',
      movedBetweenCountAndEntry: '-1',
      alreadyBookedByCountNumber: null,
    });

    const blindDto = serializeInventoryCount(
      { ...count, blind_count: true },
      undefined,
      state,
    );
    expect(blindDto.lines[0]).toMatchObject({
      onHandAtCount: null,
      bookingDifference: null,
      movedBetweenCountAndEntry: null,
      alreadyBookedByCountNumber: null,
    });
  });
});

describe('serializeInventoryCount catalog codes (AUT-3157)', () => {
  it('includes ean and oemNormalized on serialized lines', () => {
    const dto = serializeInventoryCount(
      build({ firstName: 'Max', lastName: 'Muster', employees: [] }),
    );
    expect(dto.lines[0].ean).toBe('4009026100071');
    expect(dto.lines[0].oemNormalized).toEqual(['04E115561T']);
  });
});
