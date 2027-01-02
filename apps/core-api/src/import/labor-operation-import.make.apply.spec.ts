import { describe, expect, it, vi } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import type { ImportAuditWriter } from './import-audit.writer.js';
import { applyLaborOperationImportRow } from './labor-operation-import.apply.js';

function harness(existing?: Record<string, unknown>) {
  const tx = {
    laborOperation: {
      create: vi.fn().mockResolvedValue({
        id: 'op-new',
        code: 'EX-A1',
        description: 'Oil change',
        standard_aw: 1.5,
        hourly_rate: 85,
        internal_cost: null,
        category_id: null,
        fitments: [],
      }),
      findFirst: vi.fn().mockResolvedValue(existing ?? null),
      update: vi.fn().mockResolvedValue({}),
    },
    vehicleMakeAlias: { findFirst: vi.fn().mockResolvedValue(null) },
    brand: { upsert: vi.fn().mockResolvedValue({ id: 42 }) },
    externalIdMapping: {
      create: vi.fn().mockResolvedValue({}),
      upsert: vi.fn().mockResolvedValue({}),
    },
    importJobRow: { update: vi.fn().mockResolvedValue({}) },
  };
  const ctx = {
    tenantId: 'tenant-1',
    job: {
      id: 'job-1',
      source_system: 'incadea',
      options_json: { update_existing: true },
    },
    actorUserId: 'user-1',
    audit: {
      writeEntityAudit: vi.fn().mockResolvedValue(undefined),
    } as unknown as ImportAuditWriter,
  };
  return { tx, ctx };
}

const payload = {
  external_id: '1',
  code: 'EX-A1',
  source_code: 'A1',
  make: 'Example Make',
  description: 'Oil change',
  standard_aw: 1.5,
  hourly_rate: 85,
  internal_cost: null,
  category_id: null,
  fitment: null,
};

describe('labor-operation-import.apply make-scoped', () => {
  it('creates the brand and sets make_brand_id', async () => {
    const { tx, ctx } = harness();
    await applyLaborOperationImportRow(tx as never, ctx, {
      row_no: 1,
      action: ImportRowAction.CREATE,
      entity_id: null,
      external_id: '1',
      normalized_json: { ...payload },
    });
    expect(tx.brand.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id_normalized_name: {
            tenant_id: 'tenant-1',
            normalized_name: 'EXAMPLEMAKE',
          },
        },
      }),
    );
    expect(tx.laborOperation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ code: 'EX-A1', make_brand_id: 42 }),
      }),
    );
  });

  it('never re-codes an existing operation', async () => {
    const { tx, ctx } = harness({
      id: 'op-1',
      code: 'EX-A1',
      description: 'Old',
      standard_aw: 1.5,
      hourly_rate: 85,
      internal_cost: null,
      category_id: null,
      make_brand_id: null,
      fitments: [],
    });
    await applyLaborOperationImportRow(tx as never, ctx, {
      row_no: 1,
      action: ImportRowAction.UPDATE,
      entity_id: 'op-1',
      external_id: '1',
      normalized_json: { ...payload, code: 'ZZ-A1' },
    });
    const data = tx.laborOperation.update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('code');
    expect(data).toMatchObject({
      description: 'Oil change',
      make_brand_id: 42,
    });
  });
});
