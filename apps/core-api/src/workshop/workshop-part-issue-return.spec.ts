import { describe, expect, it, vi, type Mock } from 'vitest';
import { PartsReservationStatus, Prisma } from '@prisma/client';
import {
  allocateIssuedReturn,
  type IssuedReturn,
  returnIssuedPartsToBins,
} from './workshop-part-issue-return.js';

const TWO = new Prisma.Decimal(2);

const slice = (id: string, overrides?: Record<string, unknown>) => ({
  id,
  status: PartsReservationStatus.FULFILLED,
  quantity_consumed: TWO,
  location_id: 'bin-1',
  purchase_order_item_id: null,
  detached_at: null,
  requisition_line: null,
  workshop_task_line_item: {
    id: `line-${id}`,
    workshop_task_id: 'task-1',
    item_no: null,
    description: 'Zündkerze',
    catalog_item_id: 'cat-1',
    catalog_item: { unit: 'pcs' },
  },
  ...overrides,
});

const issueRow = (
  reservationId: string,
  quantity: number,
  costBasis: Prisma.Decimal | null = new Prisma.Decimal('4.5'),
) => ({
  id: `row-${reservationId}`,
  item_id: 'cat-1',
  location_id: 'tote-1',
  parts_reservation_id: reservationId,
  quantity: new Prisma.Decimal(-quantity),
  cost_basis: costBasis,
});

/** 2 pieces of the issue row came back before; the booking is not linked to it. */
const partialReturnRow = (reservationId: string) => ({
  ...issueRow(reservationId, -2),
  id: `return-${reservationId}`,
  reference_id: `WO-RETURN-row-${reservationId}`,
});

function run(
  slices: ReturnType<typeof slice>[],
  rows: ReturnType<typeof issueRow>[],
  updated = 1,
  returns: IssuedReturn[] = slices.map(({ id }) => ({
    reservationId: id,
    quantity: TWO,
    locationId: 'bin-2',
  })),
) {
  const updateMany = vi.fn().mockResolvedValue({ count: updated });
  const recordTransactions = vi.fn().mockResolvedValue([]);
  // A slice without a booking counts as imported.
  const findFirst = vi.fn(
    ({ where }: { where: { workshop_task_line_item_id: string } }) =>
      Promise.resolve(
        slices.find(
          (row) =>
            row.workshop_task_line_item.id === where.workshop_task_line_item_id,
        ) ?? null,
      ),
  );
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    partsReservation: {
      findFirst,
      findMany: vi.fn().mockResolvedValue(slices),
      updateMany,
    },
    inventoryTransaction: { findMany: vi.fn().mockResolvedValue(rows) },
    externalIdMapping: {
      findFirst: vi.fn().mockResolvedValue({ id: 'map-1' }),
    },
    site: {
      findFirstOrThrow: vi.fn().mockResolvedValue({ legal_entity_id: null }),
    },
    invoiceItem: { findFirst: vi.fn().mockResolvedValue(null) },
    storageLocation: { findFirst: vi.fn().mockResolvedValue({ id: 'bin' }) },
  };
  const result = returnIssuedPartsToBins(tx as never, {
    tenantId: 'tenant-1',
    siteId: 'site-1',
    ledger: { recordTransactions } as never,
    valuation: { resolveLastEk: vi.fn() },
    returns,
  });
  return { result, updateMany, recordTransactions, findFirst };
}

/** What was booked back onto the issue rows, without the moves into the bin. */
const returnedRows = (recordTransactions: Mock) =>
  (recordTransactions.mock.calls[0][0] as Array<Record<string, unknown>>)
    .filter((booking) => booking.type === 'WORKSHOP_CONSUMPTION')
    .map((booking) => ({
      quantity: Number(booking.quantity),
      cost: Number(booking.costBasis),
      reference: booking.referenceId,
      reverses: booking.reversalOfTransactionId,
    }));

describe('returnIssuedPartsToBins (AUT-4826)', () => {
  it('reverses the issue at its own cost and moves the stock on to the bin in one batch', async () => {
    const { result, recordTransactions, updateMany } = run(
      [slice('a')],
      [issueRow('a', 2)],
    );

    await expect(result).resolves.toEqual([
      {
        lineId: 'line-a',
        taskId: 'task-1',
        label: 'Zündkerze',
        returned: TWO,
        locationIds: ['bin-2'],
      },
    ]);
    expect(recordTransactions).toHaveBeenCalledTimes(1);
    const bookings = recordTransactions.mock.calls[0][0] as Array<
      Record<string, unknown>
    >;
    expect(
      bookings.map((booking) => ({
        type: booking.type,
        locationId: booking.locationId,
        quantity: Number(booking.quantity),
        cost: Number(booking.costBasis),
        reservation: booking.partsReservationId,
        reverses: booking.reversalOfTransactionId,
      })),
    ).toEqual([
      {
        type: 'WORKSHOP_CONSUMPTION',
        locationId: 'tote-1',
        quantity: 2,
        cost: 4.5,
        reservation: 'a',
        reverses: 'row-a',
      },
      {
        type: 'TRANSFER_OUT',
        locationId: 'tote-1',
        quantity: -2,
        cost: 4.5,
        reservation: 'a',
        reverses: undefined,
      },
      {
        type: 'TRANSFER_IN',
        locationId: 'bin-2',
        quantity: 2,
        cost: 4.5,
        reservation: 'a',
        reverses: undefined,
      },
    ]);
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: 'a',
        tenant_id: 'tenant-1',
        status: PartsReservationStatus.FULFILLED,
        quantity_consumed: TWO,
      },
      data: {
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: { increment: TWO },
        status: PartsReservationStatus.CANCELLED,
      },
    });
  });

  it('refuses a part whose bookings do not add up to the issued quantity', async () => {
    const { result, recordTransactions } = run(
      [slice('a')],
      [issueRow('a', 1)],
    );

    await expect(result).rejects.toMatchObject({
      response: { code: 'WORKSHOP_ISSUED_PART_NOT_RETURNABLE' },
    });
    expect(recordTransactions).not.toHaveBeenCalled();
  });

  it('refuses when the slice changed meanwhile', async () => {
    const { result } = run([slice('a')], [issueRow('a', 2)], 0);

    await expect(result).rejects.toMatchObject({ status: 409 });
  });

  it('detaches a slice of a purchase order and leaves an active slice open', async () => {
    const { result, updateMany } = run(
      [
        slice('po', { purchase_order_item_id: 'poi-1' }),
        slice('open', { status: PartsReservationStatus.STAGED }),
      ],
      [issueRow('po', 2), issueRow('open', 2)],
    );

    await result;

    const data = updateMany.mock.calls.map(
      ([call]: { data: Record<string, unknown> }[]) => call.data,
    );
    expect(data[0]).toMatchObject({
      status: PartsReservationStatus.CANCELLED,
      detached_at: expect.any(Date),
    });
    expect(data[1]).not.toHaveProperty('status');
    expect(data[1]).not.toHaveProperty('detached_at');
  });

  it('keeps an unknown cost unknown', async () => {
    const { result, recordTransactions } = run(
      [slice('a')],
      [issueRow('a', 2, null)],
    );

    await result;

    const bookings = recordTransactions.mock.calls[0][0] as Array<{
      costBasis: unknown;
    }>;
    expect(bookings.map((booking) => booking.costBasis)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('books imported parts one after the other in article order', async () => {
    const withItem = (id: string, catalogItemId: string) => {
      const base = slice(id);
      return {
        ...base,
        workshop_task_line_item: {
          ...base.workshop_task_line_item,
          catalog_item_id: catalogItemId,
        },
      };
    };
    const { result, recordTransactions } = run(
      [withItem('1', 'cat-b'), withItem('3', 'cat-a'), withItem('2', 'cat-a')],
      [],
    );

    await result;

    expect(
      recordTransactions.mock.calls.map(
        ([bookings]: { type: string; partsReservationId: string }[][]) =>
          bookings.map((row) => [row.type, row.partsReservationId]),
      ),
    ).toEqual([
      [['ADJUSTMENT', '2']],
      [['ADJUSTMENT', '3']],
      [['ADJUSTMENT', '1']],
    ]);
  });
});

describe('returnIssuedPartsToBins in part (AUT-4827)', () => {
  const SIX = new Prisma.Decimal(6);
  const FOUR = new Prisma.Decimal(4);
  const twoOfSix = {
    reservationId: 'a',
    quantity: TWO,
    issuedQuantity: SIX,
    locationId: 'bin-2',
  };

  it('returns 2 of 6 at the issue cost without closing the issue row', async () => {
    const { result, recordTransactions, updateMany } = run(
      [slice('a', { quantity_consumed: SIX })],
      [issueRow('a', 6)],
      1,
      [twoOfSix],
    );

    await expect(result).resolves.toMatchObject([{ returned: TWO }]);
    expect(returnedRows(recordTransactions)).toEqual([
      {
        quantity: 2,
        cost: 4.5,
        reference: 'WO-RETURN-row-a',
        reverses: undefined,
      },
    ]);
    expect(updateMany.mock.calls[0][0]).toEqual({
      where: {
        id: 'a',
        tenant_id: 'tenant-1',
        status: PartsReservationStatus.FULFILLED,
        quantity_consumed: SIX,
      },
      data: { quantity_consumed: FOUR, quantity_returned: { increment: TWO } },
    });
  });

  it('closes the row with the open rest after a partial return', async () => {
    const { result, recordTransactions } = run(
      [slice('a', { quantity_consumed: FOUR })],
      [partialReturnRow('a'), issueRow('a', 6)],
      1,
      [{ reservationId: 'a', quantity: FOUR, locationId: 'bin-2' }],
    );

    await result;

    expect(returnedRows(recordTransactions)).toEqual([
      {
        quantity: 4,
        cost: 4.5,
        reference: 'WO-UNDO-line-a-row-a',
        reverses: 'row-a',
      },
    ]);
  });

  it('takes the newest issue first, each piece at its own cost', async () => {
    const newest = { ...issueRow('a', 2, new Prisma.Decimal(6)), id: 'new' };
    const { result, recordTransactions } = run(
      [slice('a', { quantity_consumed: SIX })],
      [newest, issueRow('a', 4)],
      1,
      [{ ...twoOfSix, quantity: new Prisma.Decimal(3) }],
    );

    await result;

    expect(returnedRows(recordTransactions)).toEqual([
      {
        quantity: 2,
        cost: 6,
        reference: 'WO-UNDO-line-a-new',
        reverses: 'new',
      },
      {
        quantity: 1,
        cost: 4.5,
        reference: 'WO-RETURN-row-a',
        reverses: undefined,
      },
    ]);
  });

  it.each([
    [
      'a part of the slice without the issued quantity seen',
      { reservationId: 'a', quantity: TWO, locationId: 'bin-2' },
    ],
    ['another issued quantity', { ...twoOfSix, issuedQuantity: FOUR }],
    ['more than is issued', { ...twoOfSix, quantity: new Prisma.Decimal(7) }],
  ])('refuses %s', async (_label, entry) => {
    const { result, recordTransactions } = run(
      [slice('a', { quantity_consumed: SIX })],
      [issueRow('a', 6)],
      1,
      [entry],
    );

    await expect(result).rejects.toMatchObject({
      status: 409,
      response: { code: 'WORKSHOP_PART_ISSUE_CHANGED' },
    });
    expect(recordTransactions).not.toHaveBeenCalled();
  });

  it('leaves the rest of an imported part issued, and finds it again after its own adjustment', async () => {
    const { result, recordTransactions, updateMany, findFirst } = run(
      [slice('a', { quantity_consumed: SIX })],
      [],
      1,
      [twoOfSix],
    );

    await result;

    expect(recordTransactions.mock.calls[0][0]).toMatchObject([
      { type: 'ADJUSTMENT', quantity: TWO, locationId: 'bin-2' },
    ]);
    expect(updateMany.mock.calls[0][0]).toEqual({
      where: { tenant_id: 'tenant-1', id: 'a', quantity_consumed: SIX },
      data: { quantity_consumed: FOUR, quantity_returned: { increment: TWO } },
    });
    expect(findFirst.mock.calls[0][0]).toMatchObject({
      where: {
        inventory_transactions: { none: { type: { not: 'ADJUSTMENT' } } },
      },
    });
  });
});

describe('allocateIssuedReturn (AUT-4827)', () => {
  const issued = (id: string, day: number, quantity: number) => ({
    ...slice(id, { quantity_consumed: new Prisma.Decimal(quantity) }),
    issueSource: 'LEDGER',
    openRows: [
      {
        row: {
          ...issueRow(id, quantity),
          createdAt: new Date(Date.UTC(2026, 0, day)),
          seq: BigInt(day),
        },
        openQuantity: new Prisma.Decimal(quantity),
      },
    ],
  });
  const imported = {
    ...slice('imported'),
    issueSource: 'BEFORE_CUTOVER',
    openRows: [],
  };
  const allocate = (slices: object[], quantity: number) =>
    allocateIssuedReturn(
      slices as Parameters<typeof allocateIssuedReturn>[0],
      new Prisma.Decimal(quantity),
      'bin-2',
    ).map((entry) => [
      entry.reservationId,
      entry.quantity.toNumber(),
      entry.issuedQuantity?.toNumber(),
    ]);

  it('takes the newest issue first and parts from before the cutover last', () => {
    const slices = [imported, issued('old', 1, 3), issued('new', 2, 2)];

    expect(allocate(slices, 1)).toEqual([['new', 1, 2]]);
    expect(allocate(slices, 6)).toEqual([
      ['new', 2, 2],
      ['old', 3, 3],
      ['imported', 1, 2],
    ]);
  });

  it('refuses when the bookings do not cover the quantity', () => {
    const missing = { ...issued('a', 1, 2), issueSource: 'MISSING' };

    expect(() => allocate([missing], 1)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'WORKSHOP_ISSUED_PART_NOT_RETURNABLE',
        }),
      }),
    );
  });
});
