import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import {
  allocateDeliveryNumber,
  deliveryDayOf,
} from './sales-delivery-number.js';

function createTx(prefix: string, current: number) {
  const settings = {
    id: 'settings-1',
    legal_entity_id: 'entity-1',
    delivery_note_prefix: prefix,
  };
  const upsert = vi.fn().mockResolvedValue({ current });
  const update = vi.fn().mockResolvedValue(settings);
  const tx = {
    legalEntityFinanceSettings: {
      findFirst: vi.fn().mockResolvedValue(settings),
      update,
    },
    salesDeliverySequence: { upsert },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, upsert, update };
}

const allocate = (tx: Prisma.TransactionClient, year: number) =>
  allocateDeliveryNumber(tx, 'tenant-1', 'entity-1', year);

describe('deliveryDayOf (AUT-4530)', () => {
  it.each([
    ['23:30 on 31 December', '2026-12-31T22:30:00.000Z', '2026-12-31', 2026],
    ['00:10 on 1 January', '2026-12-31T23:10:00.000Z', '2027-01-01', 2027],
  ])('takes day and year at the site: %s', (_name, instant, day, year) => {
    expect(deliveryDayOf(new Date(instant), 'Europe/Vienna')).toEqual({
      date: new Date(`${day}T00:00:00.000Z`),
      year,
    });
  });
});

describe('allocateDeliveryNumber (AUT-4530)', () => {
  it('counts per legal entity and year with six digits, behind the lock of the settings row', async () => {
    const { tx, upsert, update } = createTx('LS-{YYYY}-', 123);

    await expect(allocate(tx, 2026)).resolves.toBe('LS-2026-000123');

    const key = {
      tenant_id: 'tenant-1',
      legal_entity_id: 'entity-1',
      year: 2026,
    };
    expect(upsert).toHaveBeenCalledWith({
      where: { tenant_id_legal_entity_id_year: key },
      update: { current: { increment: 1 } },
      create: { ...key, current: 1 },
    });
    expect(update.mock.invocationCallOrder[0]).toBeLessThan(
      upsert.mock.invocationCallOrder[0],
    );
  });

  it('counts a prefix without a year in one series', async () => {
    const { tx, upsert } = createTx('LS/', 1);

    await expect(allocate(tx, 2026)).resolves.toBe('LS/000001');
    expect(upsert.mock.calls[0][0].create.year).toBe(0);
  });
});
