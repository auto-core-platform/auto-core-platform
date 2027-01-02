import { describe, expect, it, vi } from 'vitest';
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
    customFieldDefinition: { count: vi.fn().mockResolvedValue(printable) },
    vehicle: {
      count: vi.fn().mockResolvedValue(holding),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn(),
    },
    customer: { findMany: vi.fn().mockResolvedValue([]) },
    $executeRaw: vi.fn(),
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
    expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('with KEEP writes no vehicle', async () => {
    const tx = makeTx({ holding: 2 });

    await enforcePrintRules(tx as never, vehicle, off, definition(), 'KEEP');

    expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('with CLEAR removes only this key, batch by batch until none holds it', async () => {
    const tx = makeTx({ holding: 2 });
    const rows = [{ id: 'v-1', custom_fields: { flotte: 'A', other: 'B' } }];
    tx.vehicle.findMany
      .mockResolvedValueOnce(rows) // ids of the first batch
      .mockResolvedValueOnce(rows) // its locked values
      .mockResolvedValue([]);

    await expect(
      enforcePrintRules(tx as never, vehicle, off, definition(), 'CLEAR'),
    ).resolves.toEqual({ clearedVehicles: 1 });

    expect(tx.vehicle.updateMany).toHaveBeenLastCalledWith({
      where: { id: { in: ['v-1'] }, tenant_id: 'tenant-1' },
      data: { custom_fields: { other: 'B' } },
    });
  });

  it('deletes nothing for a choice that is neither KEEP nor CLEAR', async () => {
    const tx = makeTx({ holding: 2 });

    await expect(
      enforcePrintRules(tx as never, vehicle, off, definition(), null as never),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOM_FIELD_PRINT_CHOICE_REQUIRED' },
    });
    expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('ignores a retired option that no record holds', async () => {
    await expect(
      enforcePrintRules(
        makeTx() as never,
        customer,
        off,
        definition({ options: ['Neu'], retired_options: ['Alt 🛞'] }),
      ),
    ).resolves.toEqual({ clearedVehicles: 0 });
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
