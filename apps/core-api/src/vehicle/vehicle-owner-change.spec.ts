import type { Prisma } from '@prisma/client';
import { applyOwnerChange } from './vehicle-owner-change.js';

function buildTx(values: Record<string, unknown>, printable: string[]) {
  return {
    customFieldDefinition: {
      findMany: jest.fn().mockResolvedValue(printable.map((key) => ({ key }))),
    },
    vehicle: {
      findFirst: jest.fn().mockResolvedValue({ custom_fields: values }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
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
});
