import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  reserveNewPartLines,
  syncLineReservationQuantity,
} from './workshop-line-reservation.helpers.js';

const dec = (value: number) => new Prisma.Decimal(value);

type Row = Record<string, unknown>;

function buildTx(params: {
  freeStock?: number;
  /** ON_HAND reservations of the line (active). */
  reservations?: Row[];
}) {
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    inventoryStock: {
      findMany: vi.fn().mockResolvedValue(
        params.freeStock
          ? [
              {
                id: 'stock-a',
                location_id: 'bin-a',
                quantity_on_hand: dec(params.freeStock),
                quantity_reserved: dec(0),
              },
            ]
          : [],
      ),
      findFirst: vi.fn().mockResolvedValue({ id: 'stock-a' }),
    },
    catalogItemDefaultLocation: { findMany: vi.fn().mockResolvedValue([]) },
    partsReservation: {
      findMany: vi.fn().mockResolvedValue(params.reservations ?? []),
      create: vi.fn(({ data }: { data: Row }) =>
        Promise.resolve({ id: 'new-reservation', ...data }),
      ),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

function openReservation(overrides: Row = {}): Row {
  return {
    id: 'reservation-1',
    quantity: dec(4),
    quantity_received: dec(0),
    quantity_consumed: dec(0),
    quantity_returned: dec(0),
    quantity_staged: dec(0),
    status: PartsReservationStatus.OPEN,
    kind: PartsReservationKind.ON_HAND,
    location_id: 'bin-a',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

const partLine = (overrides: Row = {}) => ({
  id: 'line-1',
  type: WorkshopLineItemType.PART,
  catalog_item_id: 'cat-1',
  quantity: dec(4),
  part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
  ...overrides,
});

describe('workshop line reservations (AUT-2038)', () => {
  const lockRows = vi.fn().mockResolvedValue(undefined);
  let atp: { reserveOnHand: Mock; releaseOnHand: Mock };

  beforeEach(() => {
    atp = {
      reserveOnHand: vi.fn().mockResolvedValue(undefined),
      releaseOnHand: vi.fn().mockResolvedValue(undefined),
    };
  });

  describe('whole pieces (AUT-4057)', () => {
    const withUnit = (unit: string, freeStock?: number) => ({
      ...buildTx({ freeStock }),
      catalogItem: { findFirst: vi.fn().mockResolvedValue({ unit }) },
    });

    it.each([
      ['with no stock', undefined],
      ['with stock', 10],
    ])('refuses 1.5 pieces %s', async (_name, freeStock) => {
      const tx = withUnit('pcs', freeStock);

      await expect(
        reserveNewPartLines(tx as never, atp as never, lockRows, 't-1', 's-1', [
          partLine({ quantity: dec(1.5) }),
        ]),
      ).rejects.toMatchObject({
        response: { code: 'STOCK_QUANTITY_NOT_WHOLE' },
      });
      expect(tx.catalogItem.findFirst).toHaveBeenCalledWith({
        where: { id: 'cat-1', tenant_id: 't-1' },
        select: { unit: true },
      });
      expect(tx.partsReservation.create).not.toHaveBeenCalled();
    });

    it('takes 1.5 litres', async () => {
      const tx = withUnit('l', 10);

      await reserveNewPartLines(
        tx as never,
        atp as never,
        lockRows,
        't-1',
        's-1',
        [partLine({ quantity: dec(1.5) })],
      );

      expect(atp.reserveOnHand).toHaveBeenCalledWith(
        { stockId: 'stock-a', quantity: dec(1.5), siteId: 's-1' },
        tx,
      );
    });

    it('refuses an edit to 1.5 pieces', async () => {
      const tx = withUnit('pcs');

      await expect(
        syncLineReservationQuantity(tx as never, atp as never, lockRows, {
          tenantId: 't-1',
          siteId: 's-1',
          line: partLine(),
          newQuantity: dec(1.5),
        }),
      ).rejects.toMatchObject({
        response: { code: 'STOCK_QUANTITY_NOT_WHOLE' },
      });
    });
  });

  describe('reserveNewPartLines', () => {
    it('reserves the full line quantity from free stock at the site', async () => {
      const tx = buildTx({ freeStock: 10 });

      await reserveNewPartLines(
        tx as never,
        atp as never,
        lockRows,
        't-1',
        's-1',
        [partLine()],
      );

      expect(atp.reserveOnHand).toHaveBeenCalledWith(
        { stockId: 'stock-a', quantity: dec(4), siteId: 's-1' },
        tx,
      );
      expect(tx.partsReservation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: 't-1',
          workshop_task_line_item_id: 'line-1',
          kind: PartsReservationKind.ON_HAND,
          status: PartsReservationStatus.OPEN,
          location_id: 'bin-a',
        }),
      });
      expect(tx.inventoryStock.findMany.mock.calls[0][0].where).toMatchObject({
        tenant_id: 't-1',
        site_id: 's-1',
      });
    });

    it('reserves only the free stock when stock is short; the rest stays a Fehlmenge', async () => {
      const tx = buildTx({ freeStock: 3 });

      await reserveNewPartLines(
        tx as never,
        atp as never,
        lockRows,
        't-1',
        's-1',
        [partLine()],
      );

      expect(atp.reserveOnHand).toHaveBeenCalledWith(
        { stockId: 'stock-a', quantity: dec(3), siteId: 's-1' },
        tx,
      );
      expect(tx.partsReservation.create).toHaveBeenCalledTimes(1);
    });

    it('books nothing when no stock is free', async () => {
      const tx = buildTx({ freeStock: 0 });

      await reserveNewPartLines(
        tx as never,
        atp as never,
        lockRows,
        't-1',
        's-1',
        [partLine()],
      );

      expect(atp.reserveOnHand).not.toHaveBeenCalled();
      expect(tx.partsReservation.create).not.toHaveBeenCalled();
    });

    it.each([
      ['a labor line', { type: WorkshopLineItemType.LABOR }],
      ['a free-text part line', { catalog_item_id: null }],
      [
        'a requested (not pending) line',
        { part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED },
      ],
    ])('skips %s', async (_name, overrides) => {
      const tx = buildTx({ freeStock: 10 });

      await reserveNewPartLines(
        tx as never,
        atp as never,
        lockRows,
        't-1',
        's-1',
        [partLine(overrides)],
      );

      expect(tx.inventoryStock.findMany).not.toHaveBeenCalled();
      expect(atp.reserveOnHand).not.toHaveBeenCalled();
    });
  });

  describe('syncLineReservationQuantity', () => {
    const line = {
      id: 'line-1',
      catalog_item_id: 'cat-1',
      quantity: dec(4),
      part_execution_status: null,
    };

    it('reserves only the delta when the quantity grows and stock exists', async () => {
      const tx = buildTx({
        freeStock: 10,
        reservations: [openReservation()],
      });

      await syncLineReservationQuantity(tx as never, atp as never, lockRows, {
        tenantId: 't-1',
        siteId: 's-1',
        line,
        newQuantity: dec(6),
      });

      expect(atp.reserveOnHand).toHaveBeenCalledWith(
        { stockId: 'stock-a', quantity: dec(2), siteId: 's-1' },
        tx,
      );
    });

    it('keeps the existing reservation and adds at most the free stock when the delta is not fully in stock', async () => {
      const tx = buildTx({ freeStock: 1, reservations: [openReservation()] });

      await syncLineReservationQuantity(tx as never, atp as never, lockRows, {
        tenantId: 't-1',
        siteId: 's-1',
        line,
        newQuantity: dec(6),
      });

      expect(atp.reserveOnHand).toHaveBeenCalledWith(
        { stockId: 'stock-a', quantity: dec(1), siteId: 's-1' },
        tx,
      );
      expect(tx.partsReservation.updateMany).not.toHaveBeenCalled();
    });

    it('shrinks the open reservation and gives the stock back when the quantity drops', async () => {
      const tx = buildTx({ reservations: [openReservation()] });

      await syncLineReservationQuantity(tx as never, atp as never, lockRows, {
        tenantId: 't-1',
        siteId: 's-1',
        line,
        newQuantity: dec(3),
      });

      expect(tx.partsReservation.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          tenant_id: 't-1',
          id: 'reservation-1',
          status: PartsReservationStatus.OPEN,
        }),
        data: { quantity: dec(3) },
      });
      expect(atp.releaseOnHand).toHaveBeenCalledWith(
        { stockId: 'stock-a', quantity: dec(1) },
        tx,
      );
    });

    it('cancels an open reservation that is no longer needed', async () => {
      const tx = buildTx({ reservations: [openReservation()] });

      await syncLineReservationQuantity(tx as never, atp as never, lockRows, {
        tenantId: 't-1',
        siteId: 's-1',
        line,
        newQuantity: dec(0),
      });

      expect(tx.partsReservation.updateMany).toHaveBeenCalledWith({
        where: expect.any(Object),
        data: { quantity: 0, status: PartsReservationStatus.CANCELLED },
      });
      expect(atp.releaseOnHand).toHaveBeenCalledWith(
        { stockId: 'stock-a', quantity: dec(4) },
        tx,
      );
    });

    it('never shrinks below the quantity that is already staged', async () => {
      const tx = buildTx({
        reservations: [
          openReservation({
            quantity_received: dec(3),
            quantity_staged: dec(3),
          }),
        ],
      });

      await syncLineReservationQuantity(tx as never, atp as never, lockRows, {
        tenantId: 't-1',
        siteId: 's-1',
        line,
        newQuantity: dec(1),
      });

      expect(tx.partsReservation.updateMany).toHaveBeenCalledWith({
        where: expect.any(Object),
        data: { quantity: dec(3), status: PartsReservationStatus.STAGED },
      });
      expect(atp.releaseOnHand).toHaveBeenCalledWith(
        { stockId: 'stock-a', quantity: dec(1) },
        tx,
      );
    });

    describe('with a requisition reservation on the same line', () => {
      const requisition = () =>
        openReservation({
          id: 'reservation-req',
          kind: PartsReservationKind.REQUISITION,
          quantity: dec(2),
          location_id: null,
          createdAt: new Date('2026-02-01T00:00:00Z'),
        });
      const mixedLine = { ...line, quantity: dec(6) };

      it.each([
        ['shrinks to 3: gives back 3 of the on-hand 4', 3, dec(1)],
        ['shrinks to 2: gives back all 4 on-hand', 2, dec(0)],
      ])('%s', async (_name, newQuantity, remaining) => {
        const tx = buildTx({
          reservations: [openReservation(), requisition()],
        });

        await syncLineReservationQuantity(tx as never, atp as never, lockRows, {
          tenantId: 't-1',
          siteId: 's-1',
          line: mixedLine,
          newQuantity: dec(newQuantity),
        });

        expect(tx.partsReservation.updateMany).toHaveBeenCalledTimes(1);
        expect(tx.partsReservation.updateMany).toHaveBeenCalledWith({
          where: expect.objectContaining({ id: 'reservation-1' }),
          data: remaining.eq(0)
            ? { quantity: 0, status: PartsReservationStatus.CANCELLED }
            : { quantity: remaining },
        });
        expect(atp.releaseOnHand).toHaveBeenCalledWith(
          { stockId: 'stock-a', quantity: dec(4).sub(remaining) },
          tx,
        );
      });

      it('grows to 7: books only the 1 missing piece instead of failing the edit', async () => {
        const tx = buildTx({
          freeStock: 5,
          reservations: [openReservation(), requisition()],
        });

        await syncLineReservationQuantity(tx as never, atp as never, lockRows, {
          tenantId: 't-1',
          siteId: 's-1',
          line: mixedLine,
          newQuantity: dec(7),
        });

        expect(atp.reserveOnHand).toHaveBeenCalledWith(
          { stockId: 'stock-a', quantity: dec(1), siteId: 's-1' },
          tx,
        );
      });
    });

    it.each([
      { name: 'free stock covers the quantity', freeStock: 10, expected: 6 },
      { name: 'free stock is below the quantity', freeStock: 3, expected: 3 },
    ])(
      'reserves an unreserved pending-pick line on a quantity change: $name',
      async ({ freeStock, expected }) => {
        const tx = buildTx({ freeStock, reservations: [] });

        await syncLineReservationQuantity(tx as never, atp as never, lockRows, {
          tenantId: 't-1',
          siteId: 's-1',
          line: {
            ...line,
            part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
          },
          newQuantity: dec(6),
        });

        expect(atp.reserveOnHand).toHaveBeenCalledWith(
          { stockId: 'stock-a', quantity: dec(expected), siteId: 's-1' },
          tx,
        );
      },
    );

    it('leaves an unreserved line that is not waiting for picking alone', async () => {
      const tx = buildTx({ freeStock: 10, reservations: [] });

      await syncLineReservationQuantity(tx as never, atp as never, lockRows, {
        tenantId: 't-1',
        siteId: 's-1',
        line,
        newQuantity: dec(6),
      });

      expect(atp.reserveOnHand).not.toHaveBeenCalled();
      expect(tx.partsReservation.create).not.toHaveBeenCalled();
    });
  });
});
