import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { Prisma as PrismaValue } from '@prisma/client';
import {
  assertItemDeliveryNoteNotBooked,
  assertVendorDeliveryNoteNotBooked,
} from './delivery-note-duplicate.js';

const scope = {
  tenantId: 'tenant-1',
  siteIds: ['site-1'],
  itemId: 'item-1',
  reference: 'LS_1',
};

const quantity = (value: number) => new PrismaValue.Decimal(value);

function fakeTx(data: {
  ledger?: unknown[];
  receipts?: unknown[];
  order?: unknown;
}) {
  const tx = {
    inventoryTransaction: {
      findMany: vi.fn().mockResolvedValue(data.ledger ?? []),
    },
    purchaseReceipt: {
      findMany: vi.fn().mockResolvedValue(data.receipts ?? []),
    },
    purchaseOrder: {
      findFirst: vi.fn().mockResolvedValue(data.order ?? null),
    },
  };
  return { tx, client: tx as unknown as Prisma.TransactionClient };
}

const manualRow = (reference: string, createdAt: Date) => ({
  reference_id: reference,
  quantity: quantity(10),
  createdAt,
  created_by: { firstName: 'Anna', lastName: 'Huber', employees: [] },
});

const orderReceipt = (createdAt: Date) => ({
  delivery_note_number: 'ls_1',
  createdAt,
  received_by_user: null,
  lines: [{ quantity: quantity(2) }, { quantity: quantity(3) }],
});

describe('delivery note booked before (AUT-3133)', () => {
  it('looks only at the tenant', async () => {
    const { tx, client } = fakeTx({});

    await assertItemDeliveryNoteNotBooked(client, scope);

    for (const lookup of [tx.inventoryTransaction, tx.purchaseReceipt]) {
      expect(lookup.findMany.mock.calls[0][0].where).toMatchObject({
        tenant_id: 'tenant-1',
      });
    }
  });

  it('ignores a number that only matches as a wildcard pattern', async () => {
    const { client } = fakeTx({ ledger: [manualRow('LSX1', new Date())] });

    await expect(
      assertItemDeliveryNoteNotBooked(client, scope),
    ).resolves.toBeUndefined();
  });

  it('names the later of the manual and the order receipt', async () => {
    const earlier = new Date(Date.now() - 60_000);
    const later = new Date();
    const { client } = fakeTx({
      ledger: [manualRow('LS_1', earlier)],
      receipts: [orderReceipt(later)],
    });

    await expect(
      assertItemDeliveryNoteNotBooked(client, scope),
    ).rejects.toMatchObject({
      response: {
        code: 'DELIVERY_NOTE_ALREADY_BOOKED',
        quantity: '5',
        bookedAt: later.toISOString(),
        bookedBy: null,
      },
    });
  });

  it('leaves an unknown order to the receipt itself', async () => {
    const { tx, client } = fakeTx({});

    await assertVendorDeliveryNoteNotBooked(client, {
      tenantId: 'tenant-1',
      siteId: 'site-1',
      orderId: 'order-1',
      reference: 'LS-1',
    });

    expect(tx.purchaseReceipt.findMany).not.toHaveBeenCalled();
  });

  it('refuses a number the supplier already delivered', async () => {
    const { tx, client } = fakeTx({
      order: { vendor_id: 'vendor-1' },
      receipts: [orderReceipt(new Date())],
    });

    await expect(
      assertVendorDeliveryNoteNotBooked(client, {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        orderId: 'order-1',
        reference: 'LS_1',
      }),
    ).rejects.toMatchObject({ response: { quantity: '5' } });
    expect(tx.purchaseReceipt.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      reversed_at: null,
      purchase_order: { vendor_id: 'vendor-1', site_id: 'site-1' },
    });
  });
});
