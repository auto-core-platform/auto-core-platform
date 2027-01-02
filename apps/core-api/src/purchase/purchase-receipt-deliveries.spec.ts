import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  complainedUnits,
  receiptDeliveries,
} from './purchase-receipt-deliveries.js';

const dec = (value: number) => new Prisma.Decimal(value);
const receipt = (id: string, day: string, note: string | null = null) => ({
  id,
  delivery_note_number: note,
  received_on: new Date(`${day}T00:00:00.000Z`),
  createdAt: new Date(`${day}T08:00:00.000Z`),
});
const november = receipt('r-1', '2026-11-28', 'LS-1');
const december = receipt('r-2', '2026-12-03');

describe('receiptDeliveries (AUT-4880)', () => {
  it('sums the units of one receipt and lists the oldest delivery first', () => {
    expect(
      receiptDeliveries([
        { receipt: december, quantity: dec(4) },
        { receipt: november, quantity: dec(0.1) },
        { receipt: november, quantity: dec(0.2) },
      ]),
    ).toEqual([
      { receivedOn: '2026-11-28', deliveryNoteNumber: 'LS-1', quantity: 0.3 },
      { receivedOn: '2026-12-03', deliveryNoteNumber: null, quantity: 4 },
    ]);
  });
});

describe('complainedUnits (AUT-4880)', () => {
  const load = (received: number, quantity: number, uncounted: number) => {
    const findComplaints = vi.fn().mockResolvedValue([
      {
        purchase_order_item_id: 'poi-1',
        quantity: dec(quantity),
        uncounted_quantity: dec(uncounted),
        return: { purchase_receipt_id: 'r-1' },
      },
    ]);
    const prisma = {
      supplierReturnLine: { findMany: findComplaints },
      purchaseReceipt: { findMany: vi.fn().mockResolvedValue([november]) },
    } as unknown as Prisma.TransactionClient;
    const units = complainedUnits(prisma, 'tenant-1', [
      {
        id: 'poi-1',
        quantity_received: dec(received),
        receipt_lines: [{ receipt: december, quantity: dec(8) }],
      },
    ]);
    return { units, findComplaints };
  };
  const quantities = async (units: ReturnType<typeof complainedUnits>) =>
    (await units).get('poi-1')?.map((row) => row.quantity.toNumber());

  it('gives counted units the receipt of their complaint', async () => {
    const { units } = load(10, 2, 0);
    expect((await units).get('poi-1')).toEqual([
      { receipt: november, quantity: dec(2) },
    ]);
  });

  it('leaves out units that are still open for a redelivery', async () => {
    expect(await quantities(load(9, 3, 2).units)).toEqual([1]);
    expect(await quantities(load(9, 2, 2).units)).toBeUndefined();
  });

  it('never gives more than the order line counts without a receipt line', async () => {
    expect(await quantities(load(9, 2, 0).units)).toEqual([1]);
  });

  it('asks for no complaints when the receipt lines cover everything', async () => {
    const { units, findComplaints } = load(8, 2, 0);
    expect((await units).size).toBe(0);
    expect(findComplaints).not.toHaveBeenCalled();
  });
});
