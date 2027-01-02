import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CostBearer,
  CustomFieldEntity,
  CustomFieldType,
  Prisma,
} from '@prisma/client';
import { MARKETING_FLAG_STORAGE_KEYS } from '../customer/customer-marketing-flags.js';
import {
  buildCustomFieldBlocks,
  loadCustomFieldBlocks,
  type PrintableFieldDefinition,
} from './invoice-snapshot-custom-fields.js';

const field = (
  key: string,
  extra: Partial<PrintableFieldDefinition> = {},
): PrintableFieldDefinition => ({
  entity: CustomFieldEntity.CUSTOMER,
  key,
  type: CustomFieldType.TEXT,
  label: `Feld ${key}`,
  label_en: null,
  option_labels_en: null,
  sort_order: 0,
  ...extra,
});

const typed = [
  field('ja', { type: CustomFieldType.BOOLEAN }),
  field('nein', { type: CustomFieldType.BOOLEAN }),
  field('zahl', { type: CustomFieldType.NUMBER }),
  field('datum', { type: CustomFieldType.DATE }),
  field('wahl', {
    type: CustomFieldType.SELECT,
    label_en: 'Choice',
    option_labels_en: { Gold: 'Golden' },
  }),
  field('ohne', { type: CustomFieldType.SELECT }),
];

const source = (values: Record<string, unknown>) => ({
  type: CustomFieldEntity.CUSTOMER,
  id: 'customer-1',
  values,
});

const [reserved] = MARKETING_FLAG_STORAGE_KEYS;

describe('buildCustomFieldBlocks (AUT-4285)', () => {
  const values = {
    ja: true,
    nein: false,
    zahl: 1234.56789,
    datum: '2026-03-01',
    wahl: 'Gold',
    ohne: 'Silber',
  };

  it.each([
    ['de', ['1.3.2026', 'Ja', 'Nein', 'Silber', 'Gold', '1.234,56789']],
    ['en', ['1.3.2026', 'Yes', 'No', 'Silber', 'Golden', '1.234,56789']],
  ] as const)('formats each type for a %s document', (locale, formatted) => {
    const [block] = buildCustomFieldBlocks(typed, [source(values)], locale);

    // Same position everywhere, so the keys decide: datum, ja, nein, ohne, wahl, zahl.
    expect(block.fields.map((entry) => entry.formatted)).toEqual(
      formatted.map((text, index) =>
        index === 0 ? expect.stringMatching(/^0?1\.0?3\.2026$/) : text,
      ),
    );
  });

  it('puts the fields in display order, whatever their keys', () => {
    const [block] = buildCustomFieldBlocks(
      [field('alpha', { sort_order: 2 }), field('zeta', { sort_order: 1 })],
      [source({ alpha: 'A', zeta: 'Z' })],
      'de',
    );

    expect(block.fields.map((entry) => entry.key)).toEqual(['zeta', 'alpha']);
  });

  it('keeps zero and false, leaves out empty values, reserved keys and sources without a value', () => {
    const blocks = buildCustomFieldBlocks(
      [
        field('null_wert', { type: CustomFieldType.NUMBER }),
        field('leer'),
        field('fehlt'),
        field(reserved),
        field('auftrag', { entity: CustomFieldEntity.WORKSHOP_ORDER }),
      ],
      [
        source({ null_wert: 0, leer: '  ', [reserved]: 'x' }),
        { type: CustomFieldEntity.WORKSHOP_ORDER, id: 'order-1', values: {} },
      ],
      'de',
    );

    expect(blocks).toEqual([
      {
        source_type: CustomFieldEntity.CUSTOMER,
        source_id: 'customer-1',
        fields: [expect.objectContaining({ key: 'null_wert', value: 0 })],
      },
    ]);
  });
});

describe('loadCustomFieldBlocks (AUT-4285)', () => {
  const tx = {
    customFieldDefinition: { findMany: vi.fn() },
    tenant: { findUniqueOrThrow: vi.fn() },
    customer: { findFirstOrThrow: vi.fn() },
    workshopOrder: { findFirstOrThrow: vi.fn() },
    vehicle: { findFirstOrThrow: vi.fn() },
  };
  const load = (invoice: object = {}) =>
    loadCustomFieldBlocks(
      tx as unknown as Prisma.TransactionClient,
      'tenant-1',
      { customer_id: 'customer-1', vehicle_id: 'vehicle-1', ...invoice },
      'de',
    );

  beforeEach(() => {
    vi.resetAllMocks();
    tx.customFieldDefinition.findMany.mockResolvedValue([
      field('nummer'),
      field('flotte', { entity: CustomFieldEntity.VEHICLE }),
    ]);
    tx.tenant.findUniqueOrThrow.mockResolvedValue({
      custom_fields_enabled: true,
    });
    tx.customer.findFirstOrThrow.mockResolvedValue({
      id: 'customer-1',
      is_walk_in: false,
      custom_fields: { nummer: 'K-1' },
    });
    tx.vehicle.findFirstOrThrow.mockResolvedValue({
      id: 'vehicle-1',
      owner_change_count: 3,
      custom_fields: { flotte: 'FL-1' },
    });
  });

  const sourceTypes = async (invoice?: object) =>
    (await load(invoice)).map((block) => block.source_type);

  it('asks only for active printable definitions of the tenant', async () => {
    await load();

    expect(tx.customFieldDefinition.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          print_on_invoice: true,
          archived: false,
        },
      }),
    );
  });

  it('takes the header fields from the billed customer, not the order customer', async () => {
    tx.workshopOrder.findFirstOrThrow.mockResolvedValue({
      id: 'order-1',
      customer_id: 'driver-1',
      vehicle_id: 'vehicle-1',
      vehicle_owner_change_count: 3,
      custom_fields: {},
    });

    await load({ customer_id: 'payer-1', workshop_order_id: 'order-1' });

    expect(tx.customer.findFirstOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'payer-1', tenant_id: 'tenant-1' },
      }),
    );
  });

  it('takes the sold vehicle of a vehicle sale without comparing counts', async () => {
    await expect(sourceTypes({ vehicle_sale_id: 'sale-1' })).resolves.toEqual([
      'CUSTOMER',
      'VEHICLE',
    ]);
  });

  it('takes no vehicle for a parts sale', async () => {
    await expect(sourceTypes()).resolves.toEqual(['CUSTOMER']);
    expect(tx.vehicle.findFirstOrThrow).not.toHaveBeenCalled();
  });

  it('takes no customer fields for an anonymous sale', async () => {
    tx.customer.findFirstOrThrow.mockResolvedValue({
      id: 'customer-1',
      is_walk_in: true,
      custom_fields: { nummer: 'K-1' },
    });

    await expect(load()).resolves.toEqual([]);
  });

  it.each([CostBearer.WARRANTY, CostBearer.GOODWILL, CostBearer.INTERNAL])(
    'reads nothing when the cost bearer is %s',
    async (cost_bearer) => {
      await expect(load({ cost_bearer })).resolves.toEqual([]);
      expect(tx.customFieldDefinition.findMany).not.toHaveBeenCalled();
    },
  );

  it('prints nothing while custom fields are switched off for the tenant', async () => {
    tx.tenant.findUniqueOrThrow.mockResolvedValue({
      custom_fields_enabled: false,
    });

    await expect(load()).resolves.toEqual([]);
    expect(tx.customer.findFirstOrThrow).not.toHaveBeenCalled();
  });

  it('fails when a source record cannot be read', async () => {
    tx.customer.findFirstOrThrow.mockRejectedValue(new Error('gone'));

    await expect(load()).rejects.toThrow('gone');
  });
});
