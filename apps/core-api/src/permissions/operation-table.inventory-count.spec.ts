import { describe, expect, it } from 'vitest';
import { OPERATION_TABLE } from './operation-table.js';
import { legacyAccess } from './permission-resolver.js';

const WRITES = [
  'create',
  'open',
  'addLines',
  'writeEntry',
  'finishCounter',
  'cancel',
];

function entryOf(handler: string) {
  const entry = OPERATION_TABLE[`InventoryCountController.${handler}`];
  if (entry?.kind !== 'protected') throw new Error(`${handler} not protected`);
  return entry;
}

describe('inventory count operation table (AUT-2123)', () => {
  it.each(['list', 'cappedCount', 'detail', 'protocol'])(
    'reads InventoryCountController.%s with stock.count.read for back office and ACCOUNTING',
    (handler) => {
      const entry = entryOf(handler);
      expect(entry.permissions).toEqual(['stock.count.read']);
      expect([...entry.legacy].sort()).toEqual(
        ['ACCOUNTING', 'ADMIN', 'OWNER', 'SALES'].sort(),
      );
      expect(entry.scope).toBe('site');
    },
  );

  it.each(WRITES)(
    'keeps InventoryCountController.%s on stock.count without ACCOUNTING',
    (handler) => {
      const entry = entryOf(handler);
      expect(entry.permissions).toEqual(['stock.count']);
      expect(entry.legacy).not.toContain('ACCOUNTING');
    },
  );

  it('gives ACCOUNTING the read permission but not stock.count or stock.adjust', () => {
    const permissions = [...legacyAccess('ACCOUNTING').permissions];
    expect(permissions).toContain('stock.count.read');
    expect(permissions).not.toContain('stock.count');
    expect(permissions).not.toContain('stock.adjust');
  });
});
