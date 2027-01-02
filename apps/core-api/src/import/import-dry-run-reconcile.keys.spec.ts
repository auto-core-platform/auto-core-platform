import { describe, expect, it, vi } from 'vitest';
import { ImportEntityType } from '@prisma/client';
import { computeImportDryRunReconcileUnits } from './import-dry-run-reconcile.units.js';
import {
  IMPORT_RECONCILE_GROUP_MAX_ROWS,
  oversizedRowNosFromImportJobRows,
} from './import-dry-run-group-limit.js';
import { collectReconcileKeyGroups } from './import-dry-run-reconcile.keys.js';

describe('computeImportDryRunReconcileUnits (key components)', () => {
  function prismaWithRows(
    rows: Array<{
      row_no: number;
      external_id: string | null;
      normalized_json?: unknown;
    }>,
  ) {
    return {
      importJobRow: {
        findMany: vi.fn().mockResolvedValue(rows),
      },
    };
  }

  it('links rows that share any active reconcile key', async () => {
    const prisma = prismaWithRows([
      {
        row_no: 1,
        external_id: 'shared-ext',
        normalized_json: { email: 'a@example.com' },
      },
      {
        row_no: 600,
        external_id: 'other',
        normalized_json: { email: 'a@example.com' },
      },
      {
        row_no: 601,
        external_id: 'shared-ext',
        normalized_json: {},
      },
    ]);
    const units = await computeImportDryRunReconcileUnits(prisma as never, {
      tenantId: 't',
      jobId: 'j',
      entityType: ImportEntityType.CUSTOMER,
      batchSize: 500,
    });
    expect(units).toHaveLength(1);
    expect(units[0].replan_row_nos.sort()).toEqual([1, 600, 601]);
  });

  it('keeps independent cross-batch keys in separate units', async () => {
    const last = 40;
    const rows = Array.from({ length: last }, (_, index) => {
      const rowNo = index + 1;
      let external_id = `solo-${rowNo}`;
      if (rowNo === 1 || rowNo === last) {
        external_id = 'pair-a';
      }
      if (rowNo === 2 || rowNo === last - 1) {
        external_id = 'pair-b';
      }
      return { row_no: rowNo, external_id, normalized_json: {} };
    });
    const prisma = prismaWithRows(rows);
    const units = await computeImportDryRunReconcileUnits(prisma as never, {
      tenantId: 't',
      jobId: 'j',
      entityType: ImportEntityType.CUSTOMER,
      batchSize: 10,
    });
    expect(units).toHaveLength(2);
    const replan = units.map((unit) => unit.replan_row_nos.sort());
    expect(replan).toEqual(
      expect.arrayContaining([
        [1, last],
        [2, last - 1],
      ]),
    );
    for (const unit of units) {
      expect(unit.replan_row_nos.length).toBe(2);
    }
  });

  it('keeps a row without the shared e-mail in its holder group (AUT-3476)', async () => {
    const prisma = prismaWithRows([
      {
        row_no: 1,
        external_id: 'K1',
        normalized_json: { email: 'a@example.com' },
      },
      {
        row_no: 600,
        external_id: 'K2',
        normalized_json: {
          email: null,
          email_match: { email: 'a@example.com' },
        },
      },
    ]);
    const units = await computeImportDryRunReconcileUnits(prisma as never, {
      tenantId: 't',
      jobId: 'j',
      entityType: ImportEntityType.CUSTOMER,
      batchSize: 500,
    });

    expect(units.map((unit) => unit.replan_row_nos)).toEqual([[1, 600]]);
  });

  it('plans open orders of one vehicle and lines of one task or order together (AUT-631)', async () => {
    const unitsOf = async (rows: Array<Record<string, string>>) => {
      const prisma = prismaWithRows(
        rows.map((normalized_json, index) => ({
          row_no: index * 600 + 1,
          external_id: `X${index}`,
          normalized_json,
        })),
      );
      const units = await computeImportDryRunReconcileUnits(prisma as never, {
        tenantId: 't',
        jobId: 'j',
        entityType: ImportEntityType.OPEN_WORKSHOP_ORDER,
        batchSize: 500,
      });
      return units.map((unit) => unit.replan_row_nos);
    };
    expect(
      await unitsOf([
        { vehicle_external_id: 'V1' },
        { vehicle_external_id: 'V2' },
        { vehicle_external_id: 'V1' },
      ]),
    ).toEqual([[1, 1201]]);
    expect(
      await unitsOf([{ task_external_id: 'T1' }, { task_external_id: 'T1' }]),
    ).toEqual([[1, 601]]);
    expect(
      await unitsOf([
        { task_external_id: 'T1', order_id: 'o-1' },
        { task_external_id: 'T2', order_id: 'o-2' },
        { task_external_id: 'T3', order_id: 'o-1' },
      ]),
    ).toEqual([[1, 1201]]);
  });

  it('links vendor rows that target one stored vendor across batches', async () => {
    const prisma = prismaWithRows([
      {
        row_no: 1,
        external_id: 'L1',
        normalized_json: { target_vendor_id: 'vendor-1' },
      },
      {
        row_no: 600,
        external_id: 'L2',
        normalized_json: { email_match: { vendor_id: 'vendor-1' } },
      },
    ]);
    const units = await computeImportDryRunReconcileUnits(prisma as never, {
      tenantId: 't',
      jobId: 'j',
      entityType: ImportEntityType.VENDOR,
      batchSize: 500,
    });
    expect(units.map((unit) => unit.replan_row_nos)).toEqual([[1, 600]]);
  });
});

describe('part reconcile keys', () => {
  it('joins part numbers that differ only by case (AUT-3487)', () => {
    const groups = collectReconcileKeyGroups(ImportEntityType.PART, [
      { row_no: 1, external_id: 'a', normalized_json: { sku: 'T-1' } },
      { row_no: 600, external_id: 'b', normalized_json: { sku: 't-1' } },
    ]);
    expect(groups.get('sku:T-1')).toEqual([1, 600]);
  });
});

describe('supplier price list reconcile keys', () => {
  const row = (row_no: number, external_id: string, ean: string | null) => ({
    row_no,
    external_id,
    normalized_json: { ean },
  });

  it('joins rows of one EAN and of one number in another spelling', () => {
    const groups = collectReconcileKeyGroups(
      ImportEntityType.SUPPLIER_PRICE_LIST,
      [
        row(1, 'ab1', '4012345678901'),
        row(2, 'AB1', null),
        row(3, '2002', '4012345678901'),
      ],
    );

    expect(groups.get('article:AB1')).toEqual([1, 2]);
    expect(groups.get('ean:4012345678901')).toEqual([1, 3]);
  });

  it('does not join or refuse a long list with one unreadable EAN text', () => {
    const rows = Array.from(
      { length: IMPORT_RECONCILE_GROUP_MAX_ROWS + 1 },
      (_, index) => row(index + 1, `ART-${index}`, '4,00612E+12'),
    );

    const groups = collectReconcileKeyGroups(
      ImportEntityType.SUPPLIER_PRICE_LIST,
      rows,
    );

    expect([...groups.values()].every((rowNos) => rowNos.length === 1)).toBe(
      true,
    );
    expect(
      oversizedRowNosFromImportJobRows(
        ImportEntityType.SUPPLIER_PRICE_LIST,
        rows,
      ).size,
    ).toBe(0);
  });
});
