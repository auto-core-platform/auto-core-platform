import { describe, expect, it, vi } from 'vitest';
import { ImportRowAction, Prisma } from '@prisma/client';
import { applyCustomerImportRow } from './customer-import.apply.js';
import {
  normalizeCustomerRow,
  planCustomerDryRunRow,
  type CustomerMatchContext,
} from './customer-import.logic.js';
import type { ImportAuditWriter } from './import-audit.writer.js';

const MAPPING = {
  external_id: 'external_id',
  type: 'type',
  first_name: 'first_name',
  last_name: 'last_name',
  labor_price_group_code: 'labor_price_group_code',
};

function record(code: string) {
  return {
    external_id: 'C-1',
    type: 'PRIVATE',
    first_name: 'Synthetic',
    last_name: 'Customer',
    labor_price_group_code: code,
  };
}

describe('customer import labor price group', () => {
  it('keeps a known code in the planned payload without warning', () => {
    const { row, warnings } = normalizeCustomerRow(
      record('SYN-A'),
      MAPPING,
      {},
      undefined,
      new Set(['SYN-A']),
    );
    expect(warnings).toEqual([]);
    expect(row?.labor_price_group_code).toBe('SYN-A');
  });

  it('warns for an unknown code and imports the customer without a group', () => {
    const { row, warnings } = normalizeCustomerRow(
      record('SYN-X'),
      MAPPING,
      {},
      undefined,
      new Set(['SYN-A']),
    );
    expect(row).not.toBeNull();
    expect(row?.labor_price_group_code).toBeUndefined();
    expect(warnings).toEqual([
      expect.objectContaining({ code: 'LABOR_PRICE_GROUP_UNKNOWN' }),
    ]);
    const context: CustomerMatchContext = {
      mappingByExternalId: new Map(),
      customerByEmail: new Map(),
      customerById: new Map(),
      duplicateNameKeys: new Set(),
      externalIdSeenInFile: new Map(),
      emailHoldersInFile: new Map(),
    };
    const planned = planCustomerDryRunRow(1, row!, context, {}, warnings);
    expect(planned.action).toBe(ImportRowAction.CREATE);
    expect(planned.normalized).not.toHaveProperty('labor_price_group_code');
  });

  it('ignores the column when it is not mapped', () => {
    const { row, warnings } = normalizeCustomerRow(
      record('SYN-X'),
      { external_id: 'external_id', first_name: 'first_name' },
      {},
      undefined,
      new Set(),
    );
    expect(warnings).toEqual([]);
    expect(row?.labor_price_group_code).toBeUndefined();
  });

  it('sets labor_price_group_id from the code within the tenant on apply', async () => {
    const tx = {
      site: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
      },
      laborPriceGroup: { findFirst: vi.fn().mockResolvedValue({ id: 'g1' }) },
      customer: {
        create: vi.fn().mockResolvedValue({ id: 'c1', custom_fields: null }),
      },
      externalIdMapping: { create: vi.fn() },
      importJobRow: { update: vi.fn() },
    };
    await applyCustomerImportRow(
      tx as unknown as Prisma.TransactionClient,
      {
        tenantId: 'tenant-1',
        job: { id: 'job-1', source_system: 'synthetic:src', options_json: {} },
        actorUserId: 'user-1',
        audit: { writeEntityAudit: vi.fn() } as unknown as ImportAuditWriter,
      },
      {
        row_no: 1,
        action: ImportRowAction.CREATE,
        entity_id: null,
        external_id: 'C-1',
        normalized_json: {
          external_id: 'C-1',
          type: 'PRIVATE',
          first_name: 'Synthetic',
          last_name: 'Customer',
          labor_price_group_code: 'SYN-A',
        },
      },
    );
    expect(tx.laborPriceGroup.findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', code: 'SYN-A' },
      select: { id: true },
    });
    expect(tx.customer.create.mock.calls[0][0].data).toMatchObject({
      labor_price_group_id: 'g1',
    });
  });
});
