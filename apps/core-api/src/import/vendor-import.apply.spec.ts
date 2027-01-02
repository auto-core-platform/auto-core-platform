import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportEntityType, ImportRowAction, Prisma } from '@prisma/client';
import { applyVendorImportRow } from './vendor-import.apply.js';
import type { ImportAuditWriter } from './import-audit.writer.js';

function createTxMock() {
  return {
    vendor: {
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    externalIdMapping: {
      create: vi.fn(),
      upsert: vi.fn(),
    },
    importJobRow: {
      update: vi.fn(),
    },
  };
}

describe('vendor-import.apply', () => {
  const audit: ImportAuditWriter = {
    writeEntityAudit: vi.fn(),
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
    vi.clearAllMocks();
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

    await applyVendorImportRow(tx as unknown as Prisma.TransactionClient, ctx, {
      row_no: 1,
      action: ImportRowAction.CREATE,
      entity_id: null,
      external_id: 'V-001',
      normalized_json: {
        external_id: 'V-001',
        name: 'Autoteile Süd GmbH',
        account_number: '70001',
        email: 'orders@autoteile-sued.example',
        address_street: 'Industriestraße 12',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        brand_ids: [1, 2],
      },
    });

    expect(tx.vendor.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          name: 'Autoteile Süd GmbH',
          account_number: '70001',
          email: 'orders@autoteile-sued.example',
          address_street: 'Industriestraße 12',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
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

  it('fills a blank stored address on update but keeps a stored one with fill_empty_only', async () => {
    const tx = createTxMock();
    const stored = {
      id: 'vendor-1',
      name: 'Old',
      account_number: '70001',
      email: 'old@example.com',
      address_street: null,
      address_zip: '1010',
      address_city: null,
      address_country: null,
      supportedBrands: [],
    };
    tx.vendor.findFirst.mockResolvedValue(stored);
    tx.vendor.update.mockResolvedValue(stored);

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
          name: 'Old',
          account_number: '70001',
          email: 'old@example.com',
          address_street: 'Ring 1',
          address_zip: '9999',
          address_city: 'Graz',
          address_country: 'AT',
          brand_ids: [],
        },
      },
    );

    const data = tx.vendor.update.mock.calls[0]?.[0].data;
    expect(data).toMatchObject({
      address_street: 'Ring 1',
      address_city: 'Graz',
      address_country: 'AT',
    });
    expect(data.address_zip).toBeUndefined();
  });

  it.each([false, true])(
    'keeps stored brands for an empty brand list (fill_empty_only %o)',
    async (fillEmptyOnly) => {
      const tx = createTxMock();
      const stored = {
        id: 'vendor-1',
        name: 'Old',
        account_number: '70001',
        email: null,
        supportedBrands: [{ id: 1 }],
      };
      tx.vendor.findFirst.mockResolvedValue(stored);
      tx.vendor.update.mockResolvedValue(stored);

      await applyVendorImportRow(
        tx as unknown as Prisma.TransactionClient,
        {
          ...ctx,
          job: {
            ...ctx.job,
            options_json: { fill_empty_only: fillEmptyOnly },
          },
        },
        {
          row_no: 1,
          action: ImportRowAction.UPDATE,
          entity_id: 'vendor-1',
          external_id: 'V-001',
          normalized_json: {
            external_id: 'V-001',
            name: 'Old',
            account_number: '70001',
            brand_ids: [],
          },
        },
      );

      const data = tx.vendor.update.mock.calls[0]?.[0].data;
      expect(data.supportedBrands).toBeUndefined();
    },
  );

  it('writes the record fields and leaves no mapping without a supplier number', async () => {
    const tx = createTxMock();
    tx.vendor.create.mockResolvedValue({ id: 'vendor-new-2' });

    await applyVendorImportRow(tx as unknown as Prisma.TransactionClient, ctx, {
      row_no: 1,
      action: ImportRowAction.CREATE,
      entity_id: null,
      external_id: null,
      normalized_json: {
        external_id: '',
        name: 'Nur Name KG',
        account_number: null,
        iban: 'AT611904300234573201',
        payment_term_days: 30,
        contact: { name: 'Eva', role: null, phone: null, email: null },
      },
    });

    expect(tx.vendor.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          account_number: null,
          iban: 'AT611904300234573201',
          payment_term_days: 30,
          contacts: [{ name: 'Eva', role: null, phone: null, email: null }],
        }),
      }),
    );
    expect(tx.externalIdMapping.create).not.toHaveBeenCalled();
  });

  it('keeps a stored IBAN on update', async () => {
    const tx = createTxMock();
    const existing = {
      id: 'vendor-1',
      name: 'Alt KG',
      account_number: null,
      email: null,
      address_country: null,
      iban: 'AT611904300234573201',
      bic: 'BKAUATWW',
      skonto_percent: null,
      contacts: [],
      supportedBrands: [],
    };
    tx.vendor.findFirst.mockResolvedValue(existing);
    tx.vendor.update.mockResolvedValue(existing);

    await applyVendorImportRow(tx as unknown as Prisma.TransactionClient, ctx, {
      row_no: 1,
      action: ImportRowAction.UPDATE,
      entity_id: 'vendor-1',
      external_id: 'V-1',
      normalized_json: {
        external_id: 'V-1',
        name: 'Alt KG',
        iban: 'DE89370400440532013000',
        bic: 'COBADEFF',
        phone: '0732 1',
      },
    });

    const { data } = tx.vendor.update.mock.calls[0][0];
    expect(data.phone).toBe('0732 1');
    expect(data).not.toHaveProperty('iban');
    expect(data).not.toHaveProperty('bic');
  });

  it('refuses a chosen supplier whose stored terms the row would break', async () => {
    const tx = createTxMock();
    tx.vendor.findFirst.mockResolvedValue({
      id: 'vendor-1',
      payment_term_days: 7,
      skonto_percent: null,
      supportedBrands: [],
    });

    await expect(
      applyVendorImportRow(tx as unknown as Prisma.TransactionClient, ctx, {
        row_no: 1,
        action: ImportRowAction.UPDATE,
        entity_id: 'vendor-1',
        external_id: 'V-1',
        normalized_json: { name: 'Alt KG', skonto_days: 10, skonto_percent: 2 },
      }),
    ).rejects.toMatchObject({
      response: { code: 'IMPORT_VENDOR_SKONTO_WINDOW_TOO_LONG' },
    });
    expect(tx.vendor.update).not.toHaveBeenCalled();
  });

  it.each([
    [null, { iban: 'DE89370400440532013000', bank_confirmation_id: null }],
    ['AT611904300234573201', {}],
  ])(
    'resets a left-over phone confirmation only with a first IBAN (stored %o)',
    async (storedIban, written) => {
      const tx = createTxMock();
      const existing = {
        id: 'vendor-1',
        name: 'Alt KG',
        iban: storedIban,
        bank_confirmation_id: 'confirmation-of-cleared-iban',
        skonto_percent: null,
        supportedBrands: [],
      };
      tx.vendor.findFirst.mockResolvedValue(existing);
      tx.vendor.update.mockResolvedValue(existing);

      await applyVendorImportRow(
        tx as unknown as Prisma.TransactionClient,
        ctx,
        {
          row_no: 1,
          action: ImportRowAction.UPDATE,
          entity_id: 'vendor-1',
          external_id: 'V-1',
          normalized_json: { name: 'Alt KG', iban: 'DE89370400440532013000' },
        },
      );

      const { data } = tx.vendor.update.mock.calls[0][0];
      expect({
        ...(data.iban === undefined ? {} : { iban: data.iban }),
        ...('bank_confirmation_id' in data
          ? { bank_confirmation_id: data.bank_confirmation_id }
          : {}),
      }).toEqual(written);
    },
  );
});
