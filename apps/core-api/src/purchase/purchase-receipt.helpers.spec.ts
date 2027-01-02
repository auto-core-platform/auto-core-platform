import { describe, expect, it } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  PartsReservationStatus,
  PurchaseOrderStatus,
  Prisma,
} from '@prisma/client';
import {
  aggregateAndValidateReceiptItems,
  determinePostReceiptStatus,
  determineReceivedReservationStatus,
  isAllocatedReservation,
} from './purchase-receipt.helpers.js';

import Decimal = Prisma.Decimal;

describe('purchase-receipt.helpers', () => {
  describe('aggregateAndValidateReceiptItems', () => {
    const poItems = [
      {
        id: 'poi-1',
        catalog_item_id: 'cat-1',
        quantity: new Decimal(10),
        quantity_received: new Decimal(2),
        unit_cost: new Decimal(25),
      },
      {
        id: 'poi-2',
        catalog_item_id: 'cat-2',
        quantity: new Decimal(5),
        quantity_received: new Decimal(0),
        unit_cost: new Decimal(100),
      },
    ] as any[];

    const currentItemsMap = new Map<string, any>([
      [
        'poi-1',
        {
          id: 'poi-1',
          catalog_item_id: 'cat-1',
          quantity: new Decimal(10),
          quantity_received: new Decimal(2),
          unit_cost: new Decimal(25),
        },
      ],
      [
        'poi-2',
        {
          id: 'poi-2',
          catalog_item_id: 'cat-2',
          quantity: new Decimal(5),
          quantity_received: new Decimal(0),
          unit_cost: new Decimal(100),
        },
      ],
    ]);

    it('aggregates multiple entries for the same purchase order item', () => {
      const receivedItems = [
        { itemId: 'poi-1', quantity: 3 },
        { itemId: 'poi-1', quantity: 2 },
        { itemId: 'poi-2', quantity: 1 },
      ];

      const result = aggregateAndValidateReceiptItems(
        receivedItems,
        poItems,
        currentItemsMap,
      );

      expect(result).toHaveLength(2);

      const poi1Result = result.find((r) => r.poItem.id === 'poi-1');
      expect(poi1Result).toBeDefined();
      expect(poi1Result?.quantity.toNumber()).toBe(5);
      expect(poi1Result?.quantityReceived.toNumber()).toBe(2);

      const poi2Result = result.find((r) => r.poItem.id === 'poi-2');
      expect(poi2Result).toBeDefined();
      expect(poi2Result?.quantity.toNumber()).toBe(1);
      expect(poi2Result?.quantityReceived.toNumber()).toBe(0);
    });

    it('throws BadRequestException if itemId is missing', () => {
      const receivedItems = [{ itemId: '', quantity: 2 }];

      expect(() =>
        aggregateAndValidateReceiptItems(
          receivedItems,
          poItems,
          currentItemsMap,
        ),
      ).toThrow(
        new BadRequestException('itemId is required for each received item'),
      );
    });

    it('throws 404 PURCHASE_ORDER_ITEM_NOT_FOUND without the ID list if the item is not in the PO', () => {
      expect.assertions(3);
      const receivedItems = [{ itemId: 'unknown-item', quantity: 2 }];

      expect(() =>
        aggregateAndValidateReceiptItems(
          receivedItems,
          poItems,
          currentItemsMap,
        ),
      ).toThrow(NotFoundException);
      try {
        aggregateAndValidateReceiptItems(
          receivedItems,
          poItems,
          currentItemsMap,
        );
      } catch (e) {
        const body = (e as NotFoundException).getResponse() as {
          code: string;
          message: string;
        };
        expect(body.code).toBe('PURCHASE_ORDER_ITEM_NOT_FOUND');
        expect(body.message).not.toMatch(/unknown-item|poi-1|poi-2/);
      }
    });

    it('throws BadRequestException if current item is not found in currentItemsMap', () => {
      const receivedItems = [{ itemId: 'poi-1', quantity: 2 }];
      const incompleteMap = new Map();

      expect(() =>
        aggregateAndValidateReceiptItems(receivedItems, poItems, incompleteMap),
      ).toThrow(new BadRequestException('Item poi-1 not found in DB'));
    });

    it('ACCEPT keeps the full quantity and reports the excess over the rest', () => {
      const [item] = aggregateAndValidateReceiptItems(
        [{ itemId: 'poi-1', quantity: 10, overDelivery: 'ACCEPT' }],
        poItems,
        currentItemsMap,
      );

      expect(item.quantity.toString()).toBe('10');
      expect(item.excess.toString()).toBe('2');
    });

    it('REJECT trims the booked quantity to the open rest', () => {
      const [item] = aggregateAndValidateReceiptItems(
        [{ itemId: 'poi-1', quantity: 10, overDelivery: 'REJECT' }],
        poItems,
        currentItemsMap,
      );

      expect(item.quantity.toString()).toBe('8');
      expect(item.excess.toString()).toBe('2');
    });

    it('throws PURCHASE_RECEIPT_EXCEEDS_REMAINING with sku and open remainder if receiving more than ordered', () => {
      const receivedItems = [{ itemId: 'poi-1', quantity: 9 }];

      let thrown: unknown;
      try {
        aggregateAndValidateReceiptItems(
          receivedItems,
          poItems,
          new Map([
            ['poi-1', { ...poItems[0], catalog_item: { sku: 'SKU-1' } }],
          ]),
        );
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(BadRequestException);
      expect((thrown as BadRequestException).getResponse()).toMatchObject({
        code: 'PURCHASE_RECEIPT_EXCEEDS_REMAINING',
        sku: 'SKU-1',
        remaining: '8',
      });
    });
  });

  describe('determinePostReceiptStatus', () => {
    it('returns COMPLETED when all items have quantity_received >= quantity', () => {
      const items = [
        { quantity: new Decimal(10), quantity_received: new Decimal(10) },
        { quantity: new Decimal(5), quantity_received: new Decimal(5) },
      ];

      expect(
        determinePostReceiptStatus(items, PurchaseOrderStatus.PARTIAL),
      ).toBe(PurchaseOrderStatus.COMPLETED);
    });

    it('returns PARTIAL when some items are received but not all', () => {
      const items = [
        { quantity: new Decimal(10), quantity_received: new Decimal(4) },
        { quantity: new Decimal(5), quantity_received: new Decimal(0) },
      ];

      expect(determinePostReceiptStatus(items, PurchaseOrderStatus.SENT)).toBe(
        PurchaseOrderStatus.PARTIAL,
      );
    });

    it('returns SENT when a reversal leaves nothing received on a PARTIAL or COMPLETED order', () => {
      const items = [
        { quantity: new Decimal(10), quantity_received: new Decimal(0) },
      ];

      expect(
        determinePostReceiptStatus(items, PurchaseOrderStatus.PARTIAL),
      ).toBe(PurchaseOrderStatus.SENT);
      expect(
        determinePostReceiptStatus(items, PurchaseOrderStatus.COMPLETED),
      ).toBe(PurchaseOrderStatus.SENT);
    });

    it('returns PARTIAL when a reversal takes a COMPLETED order below its quantity', () => {
      const items = [
        { quantity: new Decimal(10), quantity_received: new Decimal(9) },
      ];

      expect(
        determinePostReceiptStatus(items, PurchaseOrderStatus.COMPLETED),
      ).toBe(PurchaseOrderStatus.PARTIAL);
    });

    it('preserves previous status when no items have been received', () => {
      const items = [
        { quantity: new Decimal(10), quantity_received: new Decimal(0) },
        { quantity: new Decimal(5), quantity_received: new Decimal(0) },
      ];

      expect(determinePostReceiptStatus(items, PurchaseOrderStatus.SENT)).toBe(
        PurchaseOrderStatus.SENT,
      );
      expect(determinePostReceiptStatus(items, PurchaseOrderStatus.DRAFT)).toBe(
        PurchaseOrderStatus.DRAFT,
      );
    });
  });

  describe('isAllocatedReservation', () => {
    it('treats OPEN and ORDERED slices as allocated', () => {
      expect(
        isAllocatedReservation({
          status: PartsReservationStatus.OPEN,
          detached_at: null,
        }),
      ).toBe(true);
      expect(
        isAllocatedReservation({
          status: PartsReservationStatus.ORDERED,
          detached_at: null,
        }),
      ).toBe(true);
    });

    it('treats CANCELLED or detached slices as free stock', () => {
      expect(
        isAllocatedReservation({
          status: PartsReservationStatus.CANCELLED,
          detached_at: null,
        }),
      ).toBe(false);
      expect(
        isAllocatedReservation({
          status: PartsReservationStatus.ORDERED,
          detached_at: new Date(),
        }),
      ).toBe(false);
      expect(isAllocatedReservation(null)).toBe(false);
    });
  });

  describe('determineReceivedReservationStatus', () => {
    it('stays ORDERED on a partial receipt', () => {
      expect(
        determineReceivedReservationStatus(new Decimal(4), new Decimal(2)),
      ).toBe(PartsReservationStatus.ORDERED);
    });

    it('becomes STAGED when the receipt covers the reserved quantity', () => {
      expect(
        determineReceivedReservationStatus(new Decimal(4), new Decimal(4)),
      ).toBe(PartsReservationStatus.STAGED);
      expect(
        determineReceivedReservationStatus(new Decimal(4), new Decimal(5)),
      ).toBe(PartsReservationStatus.STAGED);
    });
  });
});

describe('surplus on a full line (AUT-3292)', () => {
  const full = {
    id: 'poi-1',
    catalog_item_id: 'cat-1',
    quantity: 4,
    quantity_received: 4,
    unit_cost: 1,
  };
  const receive = (overDelivery?: 'ACCEPT' | 'REJECT') =>
    aggregateAndValidateReceiptItems(
      [{ itemId: 'poi-1', quantity: 2, overDelivery }],
      [full],
      new Map([[full.id, full]]),
    );

  it('takes it by ACCEPT', () => {
    const [item] = receive('ACCEPT');
    expect(item.quantity.toNumber()).toBe(2);
    expect(item.excess.toNumber()).toBe(2);
  });

  it.each([['REJECT' as const], [undefined]])(
    'refuses it with decision %s',
    (decision) => {
      expect(() => receive(decision)).toThrow(BadRequestException);
    },
  );
});
