import { PartsReservationStatus, Prisma } from '@prisma/client';
import { returnIssuedPartsToBins } from './workshop-part-issue-return.js';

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

function run(
  slices: ReturnType<typeof slice>[],
  rows: ReturnType<typeof issueRow>[],
  updated = 1,
) {
  const updateMany = jest.fn().mockResolvedValue({ count: updated });
  const recordTransactions = jest.fn().mockResolvedValue([]);
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    partsReservation: {
      // A slice without a booking counts as imported.
      findFirst: jest.fn(
        ({ where }: { where: { workshop_task_line_item_id: string } }) =>
          Promise.resolve(
            slices.find(
              (row) =>
                row.workshop_task_line_item.id ===
                where.workshop_task_line_item_id,
            ) ?? null,
          ),
      ),
      findMany: jest.fn().mockResolvedValue(slices),
      updateMany,
    },
    inventoryTransaction: { findMany: jest.fn().mockResolvedValue(rows) },
    externalIdMapping: {
      findFirst: jest.fn().mockResolvedValue({ id: 'map-1' }),
    },
    site: {
      findFirstOrThrow: jest.fn().mockResolvedValue({ legal_entity_id: null }),
    },
    invoiceItem: { findFirst: jest.fn().mockResolvedValue(null) },
    storageLocation: { findFirst: jest.fn().mockResolvedValue({ id: 'bin' }) },
  };
  const result = returnIssuedPartsToBins(tx as never, {
    tenantId: 'tenant-1',
    siteId: 'site-1',
    ledger: { recordTransactions } as never,
    valuation: { resolveLastEk: jest.fn() },
    returns: slices.map(({ id }) => ({
      reservationId: id,
      quantity: TWO,
      locationId: 'bin-2',
    })),
  });
  return { result, updateMany, recordTransactions };
}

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
      ([call]: [{ data: Record<string, unknown> }]) => call.data,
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
        ([bookings]: [Array<{ type: string; partsReservationId: string }>]) =>
          bookings.map((row) => [row.type, row.partsReservationId]),
      ),
    ).toEqual([
      [['ADJUSTMENT', '2']],
      [['ADJUSTMENT', '3']],
      [['ADJUSTMENT', '1']],
    ]);
  });
});
