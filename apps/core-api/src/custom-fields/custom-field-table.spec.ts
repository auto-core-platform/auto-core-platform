import { describe, expect, it } from 'vitest';
import { CustomFieldEntity } from '@prisma/client';
import { customFieldTable } from './custom-field-table.js';

const tx = {
  customer: { name: 'customer' },
  vehicle: { name: 'vehicle' },
  workshopOrder: { name: 'workshopOrder' },
} as never;

describe('customFieldTable (AUT-4280)', () => {
  it.each([
    [CustomFieldEntity.CUSTOMER, 'customer'],
    [CustomFieldEntity.VEHICLE, 'vehicle'],
    [CustomFieldEntity.WORKSHOP_ORDER, 'workshopOrder'],
  ])('WHEN the entity is %s THEN its table is used', (entity, name) => {
    expect(customFieldTable(tx, entity)).toEqual({ name });
  });

  it('has a table for every entity of the schema', () => {
    const tables = Object.values(CustomFieldEntity).map((entity) =>
      customFieldTable(tx, entity),
    );

    expect(tables).toEqual([
      { name: 'customer' },
      { name: 'vehicle' },
      { name: 'workshopOrder' },
    ]);
  });

  it('WHEN the entity is unknown THEN it fails instead of using another table', () => {
    expect(() => customFieldTable(tx, 'SUPPLIER' as CustomFieldEntity)).toThrow(
      'Unknown custom field entity: SUPPLIER',
    );
  });
});
