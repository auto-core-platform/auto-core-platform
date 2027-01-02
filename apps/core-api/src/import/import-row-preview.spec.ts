import { describe, expect, it, vi, type Mock } from 'vitest';
import { ImportEntityType, ImportRowAction, Prisma } from '@prisma/client';
import { REVEAL_CUSTOMER_PHONES } from '../customer/customer-phones.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  buildImportRowPreviews,
  type PreviewRow,
} from './import-row-preview.js';
import type { ImportJobOptions } from './import.types.js';

const TENANT = 'tenant-1';

function mockPrisma(records: Record<string, object[]>) {
  const models = [
    'customer',
    'vehicle',
    'vendor',
    'catalogItem',
    'laborOperation',
    'laborPriceGroup',
    'laborFitment',
    'vehicleParty',
    'vehicleNotice',
    'laborPackageVersion',
    'laborPackageItem',
    'brand',
    'revenueGroup',
    'laborCategory',
    'externalIdMapping',
  ];
  return Object.fromEntries(
    models.map((model) => [
      model,
      { findMany: vi.fn().mockResolvedValue(records[model] ?? []) },
    ]),
  ) as unknown as PrismaService & Record<string, { findMany: Mock }>;
}

function row(
  action: ImportRowAction,
  normalized: Record<string, unknown> | null,
  entityId: string | null = 'e1',
): PreviewRow {
  return { row_no: 1, action, entity_id: entityId, normalized };
}

async function preview(
  entityType: ImportEntityType,
  planned: PreviewRow,
  records: Record<string, object[]> = {},
  options: ImportJobOptions = {},
  showChanges = true,
) {
  const prisma = mockPrisma(records);
  const previews = await buildImportRowPreviews(
    prisma,
    TENANT,
    {
      entity_type: entityType,
      source_system: 'legacy',
      options,
      showChanges,
    },
    [planned],
  );
  return { prisma, ...previews.get(1)! };
}

const storedCustomer = {
  id: 'e1',
  type: 'PRIVATE',
  company_name: null,
  first_name: 'Anna',
  last_name: 'Groessl',
  email: 'anna@example.test',
  phone: '0664 1',
  phone_kind: null,
  phone_note: null,
  further_phones: [],
  payment_mode: null,
  block_level: 'NONE',
  credit_limit: new Prisma.Decimal('100.00'),
  custom_fields: { fleet: 'A' },
};

const plannedCustomer = {
  type: 'PRIVATE',
  first_name: 'Anna',
  last_name: 'Größl',
  phone: '',
  credit_limit: 100,
  custom_fields: { fleet: 'B' },
};

describe('buildImportRowPreviews', () => {
  it('WHEN a customer update is previewed THEN only the fields apply writes are listed', async () => {
    const result = await preview(
      ImportEntityType.CUSTOMER,
      row(ImportRowAction.UPDATE, plannedCustomer),
      { customer: [storedCustomer] },
    );

    expect(result.record_label).toBe('Anna Größl');
    expect(result.changes).toEqual([
      { field: 'last_name', old: 'Groessl', new: 'Größl' },
      { field: 'custom_fields.fleet', old: 'A', new: 'B' },
    ]);
    expect(result.prisma.customer.findMany).toHaveBeenCalledWith({
      where: { tenant_id: TENANT, id: { in: ['e1'] } },
      omit: REVEAL_CUSTOMER_PHONES,
    });
  });

  it('WHEN a customer gets a work number and a new preferred one THEN each column is listed', async () => {
    const result = await preview(
      ImportEntityType.CUSTOMER,
      row(ImportRowAction.UPDATE, {
        phone: '0664 2',
        phone_mobile: '0664 2',
        phone_work: '0316 5',
      }),
      { customer: [storedCustomer] },
    );

    expect(result.changes).toEqual([
      { field: 'phone', old: '0664 1', new: '0664 2' },
      { field: 'phone_mobile', old: null, new: '0664 2' },
      { field: 'phone_work', old: null, new: '0316 5' },
    ]);
  });

  it('WHEN the customer already has the numbers of the row THEN no change is listed', async () => {
    const result = await preview(
      ImportEntityType.CUSTOMER,
      row(ImportRowAction.UPDATE, {
        phone: '0664 1',
        phone_work: '+43 316 5',
      }),
      {
        customer: [
          {
            ...storedCustomer,
            further_phones: [
              { phone: '0316 5', kind: 'WORK', note: 'ab 17 Uhr' },
            ],
          },
        ],
      },
    );

    expect(result.changes).toEqual([]);
  });

  it('WHEN only empty fields are filled THEN filled values are not listed as changes', async () => {
    const result = await preview(
      ImportEntityType.CUSTOMER,
      row(ImportRowAction.UPDATE, plannedCustomer),
      { customer: [storedCustomer] },
      { fill_empty_only: true },
    );

    expect(result.changes).toEqual([]);
  });

  it('WHEN the job is no longer a dry run THEN no record is compared', async () => {
    const result = await preview(
      ImportEntityType.CUSTOMER,
      row(ImportRowAction.UPDATE, plannedCustomer),
      { customer: [storedCustomer] },
      {},
      false,
    );

    expect(result.changes).toEqual([]);
    expect(result.prisma.customer.findMany).not.toHaveBeenCalled();
  });

  it('WHEN a row has no planned values THEN it has no name and no changes', async () => {
    const result = await preview(
      ImportEntityType.CUSTOMER,
      row(ImportRowAction.ERROR, null, null),
    );

    expect(result).toMatchObject({ record_label: null, changes: [] });
  });

  it('WHEN a vehicle update is previewed THEN mileage is compared as a number', async () => {
    const result = await preview(
      ImportEntityType.VEHICLE,
      row(ImportRowAction.UPDATE, {
        make: 'VW',
        model: 'Golf',
        plate: 'W-1AB',
        mileage: 125,
        first_registration_date: '2020-03-01',
      }),
      {
        vehicle: [
          {
            id: 'e1',
            make: 'VW',
            model: 'Golf',
            plate: 'W-1AB',
            mileage: 125000,
            first_registration_date: new Date('2020-03-01T00:00:00.000Z'),
          },
        ],
      },
    );

    expect(result.record_label).toBe('VW Golf · W-1AB');
    expect(result.changes).toEqual([
      { field: 'mileage', old: 125000, new: 125 },
    ]);
  });

  it('WHEN an unknown vehicle year is filled THEN the old value is empty, not 0 (AUT-4306)', async () => {
    const result = await preview(
      ImportEntityType.VEHICLE,
      row(ImportRowAction.UPDATE, { year: 2015 }),
      { vehicle: [{ id: 'e1', year: 0 }] },
      { fill_empty_only: true },
    );
    expect(result.changes).toEqual([{ field: 'year', old: null, new: 2015 }]);
  });

  it('WHEN a price list row is previewed THEN the old prices of the row are used', async () => {
    const result = await preview(
      ImportEntityType.SUPPLIER_PRICE_LIST,
      row(ImportRowAction.UPDATE, {
        supplier_article_no: 'A-1',
        description: 'Filter',
        cost_price: 12,
        retail_price: 20,
        old_cost_price: 10,
        old_retail_price: 20,
      }),
    );

    expect(result.record_label).toBe('Filter · A-1');
    expect(result.changes).toEqual([{ field: 'cost_price', old: 10, new: 12 }]);
  });

  it('WHEN another supplier offers a part THEN no part price change is listed', async () => {
    const result = await preview(
      ImportEntityType.SUPPLIER_PRICE_LIST,
      row(ImportRowAction.UPDATE, {
        cost_price: 12,
        old_cost_price: 10,
        price_scope: 'SUPPLIER_ONLY',
      }),
    );

    expect(result.changes).toEqual([]);
  });

  it('WHEN a part changes its brand THEN the brand names are shown', async () => {
    const result = await preview(
      ImportEntityType.PART,
      row(ImportRowAction.UPDATE, {
        sku: 'S1',
        name: 'Filter',
        unit: 'Stk',
        brand_id: 2,
      }),
      {
        catalogItem: [{ id: 'e1', name: 'Filter', unit: 'Stk', brand_id: 1 }],
        brand: [
          { id: 1, name: 'Alt' },
          { id: 2, name: 'Neu' },
        ],
      },
    );

    expect(result.changes).toEqual([
      { field: 'brand_id', old: 'Alt', new: 'Neu' },
    ]);
  });

  it('WHEN a row only links ids THEN the name comes from the linked records', async () => {
    const result = await preview(
      ImportEntityType.VEHICLE_PARTY,
      row(
        ImportRowAction.CREATE,
        { vehicle_id: 'v1', customer_id: 'c1' },
        null,
      ),
      {
        vehicle: [{ id: 'v1', plate: 'W-1AB', make: 'VW', model: 'Golf' }],
        customer: [{ id: 'c1', first_name: 'Anna', last_name: 'Größl' }],
      },
    );

    expect(result.record_label).toBe('Anna Größl · W-1AB');
  });

  it('WHEN a supplier update carries another IBAN THEN the stored IBAN is not listed', async () => {
    const result = await preview(
      ImportEntityType.VENDOR,
      row(ImportRowAction.UPDATE, {
        name: 'Teile GmbH',
        iban: 'AT02',
        phone: '2',
      }),
      {
        vendor: [{ id: 'e1', name: 'Teile GmbH', iban: 'AT01', phone: '1' }],
      },
    );

    expect(result.changes).toEqual([{ field: 'phone', old: '1', new: '2' }]);
  });

  it('WHEN an opening stock row updates a bin THEN the old quantity is shown', async () => {
    const result = await preview(
      ImportEntityType.STOCK_OPENING_BALANCE,
      row(ImportRowAction.UPDATE, {
        quantity: '10.000',
        existing_quantity: '4.000',
      }),
    );

    expect(result.changes).toEqual([
      { field: 'quantity', old: '4.000', new: '10.000' },
    ]);
  });

  it('WHEN stock limits are removed THEN both old values are shown with the part name', async () => {
    const result = await preview(
      ImportEntityType.PART_SITE_SETTING,
      row(ImportRowAction.UPDATE, {
        part_id: 'e1',
        min_stock: null,
        refill_to: null,
        existing_min_stock: 4,
        existing_refill_to: 10,
      }),
      { catalogItem: [{ id: 'e1', sku: 'MU-100', name: 'Ölfilter' }] },
    );

    expect(result.record_label).toBe('Ölfilter · MU-100');
    expect(result.changes).toEqual([
      { field: 'min_stock', old: 4, new: null },
      { field: 'refill_to', old: 10, new: null },
    ]);
  });

  it('WHEN only the refill quantity changes THEN the minimum is not listed', async () => {
    const result = await preview(
      ImportEntityType.PART_SITE_SETTING,
      row(ImportRowAction.UPDATE, {
        min_stock: 4,
        refill_to: 12,
        existing_min_stock: 4,
        existing_refill_to: null,
      }),
    );

    expect(result.changes).toEqual([
      { field: 'refill_to', old: null, new: 12 },
    ]);
  });

  it('WHEN a taken over date changes THEN only that date is listed (AUT-4904)', async () => {
    const result = await preview(
      ImportEntityType.PART_SITE_HISTORY,
      row(ImportRowAction.UPDATE, {
        last_issue_date: '2021-03-14',
        last_receipt_date: null,
        first_receipt_date: '2018-06-05',
        existing_last_issue_date: '2020-01-02',
        existing_last_receipt_date: null,
        existing_first_receipt_date: '2018-06-05',
      }),
    );

    expect(result.changes).toEqual([
      { field: 'last_issue_date', old: '2020-01-02', new: '2021-03-14' },
    ]);
  });

  it('WHEN a taken over month is removed THEN the old quantity is shown (AUT-4904)', async () => {
    const result = await preview(
      ImportEntityType.PART_SITE_MONTHLY_QUANTITY,
      row(ImportRowAction.UPDATE, {
        month: '2026-10',
        quantity: null,
        existing_quantity: 12,
      }),
    );

    expect(result.changes).toEqual([{ field: 'quantity', old: 12, new: null }]);
  });

  it('WHEN only the deposit of a part differs THEN the deposit fields are listed', async () => {
    const planned = row(ImportRowAction.UPDATE, {
      name: 'Starter',
      unit: 'Stk',
      core_charge_net: 40,
      is_core_part: true,
    });
    const records = {
      catalogItem: [
        { id: 'e1', name: 'Starter', unit: 'Stk', specs: { weight: 1 } },
      ],
    };

    const written = await preview(ImportEntityType.PART, planned, records);
    expect(written.changes).toEqual([
      { field: 'core_charge_net', old: 0, new: 40 },
      { field: 'is_core_part', old: false, new: true },
    ]);

    const kept = await preview(
      ImportEntityType.PART,
      planned,
      {
        catalogItem: [
          {
            id: 'e1',
            name: 'Starter',
            unit: 'Stk',
            specs: { is_core_part: true, core_charge_net: 25 },
          },
        ],
      },
      { fill_empty_only: true },
    );
    expect(kept.changes).toEqual([]);
  });

  it('WHEN a customer update moves price group and bill-to THEN both are listed', async () => {
    const result = await preview(
      ImportEntityType.CUSTOMER,
      row(ImportRowAction.UPDATE, {
        labor_price_group_code: 'B',
        bill_to_external_id: 'K9',
      }),
      {
        customer: [
          {
            id: 'e1',
            labor_price_group_id: 'g-a',
            default_bill_to_customer_id: null,
            further_phones: [],
          },
        ],
        laborPriceGroup: [
          { id: 'g-a', code: 'A' },
          { id: 'g-b', code: 'B' },
        ],
      },
    );

    expect(result.changes).toEqual([
      { field: 'labor_price_group_code', old: 'A', new: 'B' },
      { field: 'bill_to_external_id', old: null, new: 'K9' },
    ]);
  });

  it('WHEN a supplier update changes brands and contact THEN both are listed', async () => {
    const result = await preview(
      ImportEntityType.VENDOR,
      row(ImportRowAction.UPDATE, {
        brand_ids: [2],
        contact: { name: 'Max', phone: '2' },
      }),
      {
        vendor: [
          {
            id: 'e1',
            supportedBrands: [{ id: 1, name: 'Alt' }],
            contacts: [{ name: 'Max', phone: '1' }],
          },
        ],
        brand: [{ id: 2, name: 'Neu' }],
      },
    );

    expect(result.changes).toEqual([
      { field: 'supported_brands', old: 'Alt', new: 'Neu' },
      { field: 'contact', old: 'Max, 1', new: 'Max, 2' },
    ]);
  });
});
