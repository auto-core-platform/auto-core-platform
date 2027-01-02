import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import type { CustomerPhone } from '../customer/customer-phones.js';
import { restoreUpdatedEntity } from './import-undo-writer.js';

const WORK: CustomerPhone = { phone: '0316 555', kind: 'WORK', note: null };

async function restoreCustomer(snapshot: Record<string, unknown>) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    customer: {
      findFirst: vi.fn().mockResolvedValue({
        phone: '0664 1234567',
        phone_kind: 'MOBILE',
        phone_note: null,
        further_phones: [WORK],
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  await restoreUpdatedEntity(
    tx as unknown as Prisma.TransactionClient,
    'tenant-1',
    'CUSTOMER',
    'cust-1',
    snapshot,
  );
  expect(tx.customer.updateMany).toHaveBeenCalledWith({
    where: { tenant_id: 'tenant-1', id: 'cust-1' },
    data: expect.anything(),
  });
  return { tx, data: tx.customer.updateMany.mock.calls[0][0].data };
}

describe('undo of a customer update and the phone numbers (AUT-4905)', () => {
  it('writes a snapshot with the list as it is', async () => {
    const snapshot = {
      last_name: 'Alt',
      phone: '01 2345678',
      phone_kind: 'HOME',
      phone_note: null,
      further_phones: [],
      further_phone_digits: null,
    };

    const { tx, data } = await restoreCustomer(snapshot);

    expect(data).toEqual({ ...snapshot, phone_digits: '012345678' });
    expect(tx.customer.findFirst).not.toHaveBeenCalled();
  });

  it('swaps with the stored list when an older snapshot knows only the preferred number', async () => {
    const { data } = await restoreCustomer({
      last_name: 'Alt',
      phone: '+43 316 555',
    });

    expect(data).toEqual({
      last_name: 'Alt',
      phone: '+43 316 555',
      phone_digits: '0316555',
      phone_kind: 'WORK',
      phone_note: null,
      further_phones: [{ phone: '0664 1234567', kind: 'MOBILE', note: null }],
      further_phone_digits: ' 06641234567 ',
    });
  });

  it('leaves the numbers alone when the snapshot has none of the phone columns', async () => {
    const { tx, data } = await restoreCustomer({ last_name: 'Alt' });

    expect(data).toEqual({ last_name: 'Alt' });
    expect(tx.customer.findFirst).not.toHaveBeenCalled();
  });
});
