import { CustomFieldEntity } from '@prisma/client';
import {
  enforcePrintRules,
  type PrintableDefinition,
} from './custom-field-print.js';

const definition = (
  overrides: Partial<PrintableDefinition> = {},
): PrintableDefinition => ({
  print_on_invoice: true,
  archived: false,
  label: 'Flotte',
  label_en: null,
  options: null,
  retired_options: null,
  option_labels_en: null,
  ...overrides,
});
const off = definition({ print_on_invoice: false });

function makeTx({ printable = 1, holding = 0 } = {}) {
  return {
    customFieldDefinition: { count: jest.fn().mockResolvedValue(printable) },
    vehicle: {
      count: jest.fn().mockResolvedValue(holding),
      findMany: jest.fn().mockResolvedValue([]),
    },
    customer: { findMany: jest.fn().mockResolvedValue([]) },
    $executeRaw: jest.fn().mockResolvedValue(holding),
  };
}

const target = (entity: CustomFieldEntity, key = 'flotte') => ({
  tenantId: 'tenant-1',
  entity,
  key,
});
const vehicle = target(CustomFieldEntity.VEHICLE);
const customer = target(CustomFieldEntity.CUSTOMER);

describe('enforcePrintRules (AUT-4281)', () => {
  it('checks nothing while the option is off', async () => {
    const tx = makeTx({ printable: 9 });

    await enforcePrintRules(tx as never, vehicle, off, off);

    expect(tx.customFieldDefinition.count).not.toHaveBeenCalled();
    expect(tx.vehicle.count).not.toHaveBeenCalled();
  });

  it('refuses a sixth printable field', async () => {
    const tx = makeTx({ printable: 6 });

    await expect(
      enforcePrintRules(tx as never, customer, off, definition()),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOM_FIELD_PRINT_LIMIT_EXCEEDED' },
    });
  });

  it('counts a restored printable field against the limit, an archived one not', async () => {
    const tx = makeTx({ printable: 6 });
    const archived = definition({ archived: true });

    await expect(
      enforcePrintRules(tx as never, customer, archived, definition()),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOM_FIELD_PRINT_LIMIT_EXCEEDED' },
    });
    await expect(
      enforcePrintRules(tx as never, customer, archived, archived),
    ).resolves.toEqual({ clearedVehicles: 0 });
  });

  it('refuses a field with a reserved key, whose values are system data', async () => {
    const tx = makeTx({ holding: 3 });

    await expect(
      enforcePrintRules(
        tx as never,
        target(CustomFieldEntity.VEHICLE, 'mail_stop'),
        off,
        definition(),
        'CLEAR',
      ),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOM_FIELD_KEY_RESERVED' },
    });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it.each([
    ['KEEP' as const, 0],
    ['CLEAR' as const, 1],
  ])('with %s runs %i clearing statements', async (choice, statements) => {
    const tx = makeTx({ holding: 2 });

    await enforcePrintRules(tx as never, vehicle, off, definition(), choice);

    expect(tx.$executeRaw).toHaveBeenCalledTimes(statements);
  });

  it('asks before vehicle values are printed and needs no choice when none is stored', async () => {
    await expect(
      enforcePrintRules(
        makeTx({ holding: 2 }) as never,
        vehicle,
        off,
        definition(),
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'CUSTOM_FIELD_PRINT_CHOICE_REQUIRED',
        params: { count: 2 },
      },
    });
    await expect(
      enforcePrintRules(makeTx() as never, vehicle, off, definition()),
    ).resolves.toEqual({ clearedVehicles: 0 });
  });

  it('does not ask again while the option stays on', async () => {
    const tx = makeTx({ holding: 2 });

    await enforcePrintRules(tx as never, vehicle, definition(), definition());

    expect(tx.vehicle.count).not.toHaveBeenCalled();
    expect(tx.vehicle.findMany).not.toHaveBeenCalled();
  });

  it.each([
    ['label', { label: 'Reifen 🛞' }],
    ['label_en', { label_en: 'Tyre 🛞' }],
    ['options', { options: ['Gold 🛞'] }],
    ['options', { retired_options: ['Alt 🛞'] }],
    ['option_labels_en', { option_labels_en: { Gold: '🛞' } }],
  ])(
    'refuses a printable field whose %s the PDF cannot render',
    async (field, texts) => {
      await expect(
        enforcePrintRules(
          makeTx() as never,
          customer,
          definition(),
          definition(texts),
        ),
      ).rejects.toMatchObject({
        response: {
          code: 'CUSTOM_FIELD_PRINT_UNSUPPORTED_CHARACTERS',
          printTexts: [field],
        },
      });
    },
  );

  it('reads every batch of stored values and names the records', async () => {
    const tx = makeTx();
    const rows = Array.from({ length: 500 }, (_, index) => ({
      id: `c-${index}`,
      custom_fields: { flotte: 'ok' },
    }));
    tx.customer.findMany
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([
        { id: 'c-bad', custom_fields: { flotte: '🛞' } },
      ]);

    await expect(
      enforcePrintRules(tx as never, customer, off, definition()),
    ).rejects.toMatchObject({
      response: { params: { count: 1 }, printRecords: [{ id: 'c-bad' }] },
    });
    expect(tx.customer.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          id: { gt: 'c-499' },
        }),
      }),
    );
  });
});
