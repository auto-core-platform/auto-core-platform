import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import type { VehicleParty } from '@prisma/client';
import {
  importVehicleOwners,
  isUntouchedImportOwner,
} from './import-undo-vehicle-owner.js';

const APPLIED_AT = new Date('2026-01-10T12:00:00.000Z');
const WRITTEN_AT = new Date(APPLIED_AT.getTime() - 5000);
const after = (date: Date, ms: number) => new Date(date.getTime() + ms);

function party(overrides: Partial<VehicleParty> = {}): VehicleParty {
  return {
    id: 'party-1',
    tenant_id: 'tenant-1',
    vehicle_id: 'veh-1',
    customer_id: 'cust-1',
    role: 'OWNER',
    valid_from: WRITTEN_AT,
    valid_to: null,
    source: 'LEGACY_IMPORT',
    notes: null,
    createdAt: WRITTEN_AT,
    updatedAt: WRITTEN_AT,
    ...overrides,
  };
}

describe('import-undo vehicle owner', () => {
  const owners = new Map([['veh-1', 'cust-1']]);

  it('collects holders of created rows only', () => {
    const rows = [
      {
        action: ImportRowAction.CREATE,
        entity_id: 'veh-1',
        normalized_json: { customer_id: 'cust-1' },
      },
      {
        action: ImportRowAction.CREATE,
        entity_id: 'veh-2',
        normalized_json: { customer_id: null },
      },
      {
        action: ImportRowAction.UPDATE,
        entity_id: 'veh-3',
        normalized_json: { customer_id: 'cust-1' },
      },
      {
        action: ImportRowAction.CREATE,
        entity_id: null,
        normalized_json: null,
      },
    ];

    expect([...importVehicleOwners(rows)]).toEqual([['veh-1', 'cust-1']]);
  });

  it('accepts the untouched holder the import wrote', () => {
    expect(isUntouchedImportOwner(party(), owners, APPLIED_AT)).toBe(true);
  });

  it.each([
    ['added by hand', { source: 'MANUAL' as const }],
    ['another role', { role: 'BILL_TO' as const }],
    ['another customer', { customer_id: 'cust-2' }],
    ['another vehicle', { vehicle_id: 'veh-9' }],
    ['ended', { valid_to: APPLIED_AT }],
    ['annotated', { notes: 'checked' }],
    ['edited since', { updatedAt: after(WRITTEN_AT, 2000) }],
    [
      'written after the import',
      {
        createdAt: after(APPLIED_AT, 2000),
        updatedAt: after(APPLIED_AT, 2000),
      },
    ],
  ])('keeps a party %s as a reference', (_label, overrides) => {
    expect(isUntouchedImportOwner(party(overrides), owners, APPLIED_AT)).toBe(
      false,
    );
  });
});
