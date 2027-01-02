import { describe, expect, it, vi } from 'vitest';
import { ImportEntityType } from '@prisma/client';
import { serializeCsv, parseCsvFile } from './csv-parse.util.js';
import { collectReconcileKeyGroups } from './import-dry-run-reconcile.keys.js';
import {
  IMPORT_RECONCILE_GROUP_MAX_ROWS,
  oversizedRowNosFromParsedCsv,
} from './import-dry-run-group-limit.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import { planCustomerDryRun } from './customer-import.dry-run.js';

describe('import dry-run group cap', () => {
  it('groups part rows that share a SKU or a supersession target', () => {
    const groups = collectReconcileKeyGroups(ImportEntityType.PART, [
      {
        row_no: 1,
        external_id: 'A',
        normalized_json: { sku: 'S', superseded_by_external_id: 'B' },
      },
      { row_no: 2, external_id: 'B', normalized_json: { sku: 'T' } },
      { row_no: 50, external_id: 'C', normalized_json: { sku: 'S' } },
    ]);
    expect(groups.get('sku:S')).toEqual([1, 50]);
    expect(groups.get('super:B')).toEqual([1, 2]);
  });

  it('flags every row in a group larger than the cap', () => {
    const mapping = {
      external_id: 'id',
      type: 'type',
      first_name: 'first',
      last_name: 'last',
      email: 'email',
      phone: 'phone',
      vat_id: 'vat',
      address_country: 'country',
    };
    const rows = Array.from(
      { length: IMPORT_RECONCILE_GROUP_MAX_ROWS + 1 },
      (_, index) => [
        `c${index}`,
        'PRIVATE',
        'A',
        'One',
        'same@example.com',
        '',
        '',
        'AT',
      ],
    );
    const parsed = parseCsvFile(
      Buffer.from(serializeCsv(Object.values(mapping), rows), 'utf8'),
    );
    const oversized = oversizedRowNosFromParsedCsv(
      parsed,
      mapping,
      ImportEntityType.CUSTOMER,
    );
    expect(oversized.size).toBe(IMPORT_RECONCILE_GROUP_MAX_ROWS + 1);
  });

  it('sync customer plan marks oversized email groups as IMPORT_GROUP_TOO_LARGE', async () => {
    const mapping = {
      external_id: 'id',
      type: 'type',
      first_name: 'first',
      last_name: 'last',
      email: 'email',
      phone: 'phone',
      vat_id: 'vat',
      address_country: 'country',
    };
    const rows = Array.from(
      { length: IMPORT_RECONCILE_GROUP_MAX_ROWS + 1 },
      (_, index) => [
        `c${index}`,
        'PRIVATE',
        'A',
        'One',
        'same@example.com',
        '',
        '',
        'AT',
      ],
    );
    const parsed = parseCsvFile(
      Buffer.from(serializeCsv(Object.values(mapping), rows), 'utf8'),
    );
    const prisma = {
      auditLog: { findMany: vi.fn().mockResolvedValue([]) },
      externalIdMapping: { findMany: vi.fn().mockResolvedValue([]) },
      customer: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const planned = await planCustomerDryRun(
      prisma as never,
      {
        tenantId: 't',
        sourceSystem: 'legacy',
        mapping,
        options: {},
      },
      parsed,
    );
    expect(planned).toHaveLength(IMPORT_RECONCILE_GROUP_MAX_ROWS + 1);
    for (const row of planned) {
      expect(row.errors[0]?.code).toBe(IMPORT_ERROR_CODES.GROUP_TOO_LARGE);
    }
  });
});
