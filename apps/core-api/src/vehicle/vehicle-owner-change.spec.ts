import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { applyOwnerChange } from './vehicle-owner-change.js';

function buildTx(values: Record<string, unknown>, printable: string[]) {
  return {
    customFieldDefinition: {
      findMany: vi.fn().mockResolvedValue(
        printable.map((key) => ({
          key,
          label: `Label ${key}`,
          label_en: null,
        })),
      ),
    },
    vehicle: {
      findFirst: vi.fn().mockResolvedValue({ custom_fields: values }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
  };
}

const change = (tx: ReturnType<typeof buildTx>, extra: object = {}) =>
  applyOwnerChange(tx as unknown as Prisma.TransactionClient, {
    tenantId: 'tenant-1',
    vehicleId: 'veh-1',
    previousCustomerId: 'cust-old',
    nextCustomerId: 'cust-new',
    ...extra,
  });

describe('applyOwnerChange (AUT-4283)', () => {
  it.each([
    ['the first owner', { previousCustomerId: null }],
    ['the same contact again', { nextCustomerId: 'cust-old' }],
  ])('does nothing for %s', async (_label, extra) => {
    const tx = buildTx({ nr: '1' }, ['nr']);
    await change(tx, extra);
    expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('clears printable values, counts the change and names the fields without values', async () => {
    const tx = buildTx({ nr: 'geheim', other: 'stays' }, ['nr', 'empty']);

    await change(tx, { nextCustomerId: null });

    expect(tx.vehicle.updateMany).toHaveBeenCalledWith({
      where: { id: 'veh-1', tenant_id: 'tenant-1' },
      data: {
        owner_change_count: { increment: 1 },
        custom_fields: { other: 'stays' },
      },
    });
    const [[{ data }]] = tx.auditLog.create.mock.calls;
    expect(data.changed_fields).toEqual(['custom_fields.nr']);
    expect(JSON.stringify(data)).not.toContain('geheim');
  });

  it('counts the change without a value to clear, and keeps keys written for the new owner', async () => {
    const tx = buildTx({ nr: 'new value' }, ['nr']);

    await change(tx, { keepKeys: ['nr'] });

    expect(tx.vehicle.updateMany).toHaveBeenCalledWith({
      where: { id: 'veh-1', tenant_id: 'tenant-1' },
      data: { owner_change_count: { increment: 1 } },
    });
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('AUT-4284: reports only the cleared fields, by key order, without their values', async () => {
    const tx = buildTx({ zwei: '2', eins: '1', neu: 'x' }, [
      'zwei',
      'eins',
      'neu',
      'leer',
    ]);
    const cleared: unknown[] = [];

    await change(tx, { keepKeys: ['neu'], cleared });

    expect(cleared).toEqual([
      { key: 'eins', label: 'Label eins', label_en: null },
      { key: 'zwei', label: 'Label zwei', label_en: null },
    ]);
  });
});
