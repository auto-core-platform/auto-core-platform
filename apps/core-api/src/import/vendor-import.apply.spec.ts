import { ImportEntityType, ImportRowAction, Prisma } from '@prisma/client';
import { applyVendorImportRow } from './vendor-import.apply.js';
import type { ImportAuditWriter } from './import-audit.writer.js';

function createTxMock() {
  return {
    vendor: {
      create: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    externalIdMapping: {
      create: jest.fn(),
      upsert: jest.fn(),
    },
    importJobRow: {
      update: jest.fn(),
    },
  };
}

describe('vendor-import.apply', () => {
  const audit: ImportAuditWriter = {
    writeEntityAudit: jest.fn(),
  } as unknown as ImportAuditWriter;

  const ctx = {
    tenantId: 'tenant-1',
    job: {
      id: 'job-1',
      source_system: 'incadea:pilot',
      options_json: {},
    },
    actorUserId: 'user-1',
    audit,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('creates vendor with account_number, email, supportedBrands, and external mapping', async () => {
    const tx = createTxMock();
    tx.vendor.create.mockResolvedValue({
      id: 'vendor-new-1',
      name: 'Autoteile Süd GmbH',
      account_number: '70001',
      email: 'orders@autoteile-sued.example',
      supportedBrands: [{ id: 1 }, { id: 2 }],
    });

    await applyVendorImportRow(
      tx as unknown as Prisma.TransactionClient,
      ctx,
      {
        row_no: 1,
        action: ImportRowAction.CREATE,
        entity_id: null,
        external_id: 'V-001',
        normalized_json: {
          external_id: 'V-001',
          name: 'Autoteile Süd GmbH',
          account_number: '70001',
          email: 'orders@autoteile-sued.example',
          brand_ids: [1, 2],
        },
      },
    );

    expect(tx.vendor.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          name: 'Autoteile Süd GmbH',
          account_number: '70001',
          email: 'orders@autoteile-sued.example',
          supportedBrands: { connect: [{ id: 1 }, { id: 2 }] },
        }),
      }),
    );
    expect(tx.externalIdMapping.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        entity_type: ImportEntityType.VENDOR,
        source_system: 'incadea:pilot',
        external_id: 'V-001',
        entity_id: 'vendor-new-1',
        first_seen_import_job_id: 'job-1',
      }),
    });
  });

  it('updates vendor respecting fill_empty_only for supportedBrands', async () => {
    const tx = createTxMock();
    tx.vendor.findFirst.mockResolvedValue({
      id: 'vendor-1',
      name: 'Old Name',
      account_number: '70001',
      email: 'old@example.com',
      supportedBrands: [{ id: 1 }],
    });
    tx.vendor.update.mockResolvedValue({
      id: 'vendor-1',
      name: 'Old Name',
      account_number: '70001',
      email: 'old@example.com',
      supportedBrands: [{ id: 1 }],
    });

    await applyVendorImportRow(
      tx as unknown as Prisma.TransactionClient,
      {
        ...ctx,
        job: {
          ...ctx.job,
          options_json: { update_existing: true, fill_empty_only: true },
        },
      },
      {
        row_no: 1,
        action: ImportRowAction.UPDATE,
        entity_id: 'vendor-1',
        external_id: 'V-001',
        normalized_json: {
          external_id: 'V-001',
          name: 'New Name',
          account_number: '70001',
          email: 'new@example.com',
          brand_ids: [1, 2],
        },
      },
    );

    const updateCall = tx.vendor.update.mock.calls[0]?.[0];
    expect(updateCall.data.supportedBrands).toBeUndefined();
    expect(tx.externalIdMapping.upsert).toHaveBeenCalled();
  });
});
