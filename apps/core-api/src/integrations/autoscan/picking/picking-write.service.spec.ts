import { describe, expect, it, vi, type Mock } from 'vitest';
import { ConflictException } from '@nestjs/common';
import type { TyreEventGuard } from '../../../tyre-storage/tyre-storage.service.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { ScannerPickingWriteService } from './picking-write.service.js';
import type { PickingLineView, PickingListView } from './picking-view.js';

const target: ScannerSiteTarget = {
  siteId: 'site-1',
  warehouseLocationId: null,
  receivingBinId: null,
};
const input = {
  listNumber: 'DO:2026-12-11:WH-1',
  lineId: 'a-1',
  setNumber: undefined,
};

const line = (pickedAt: string | null = null): PickingLineView => ({
  id: 'a-1',
  setNumber: 'TS-1',
  setLabel: 'Winter',
  rackCode: 'R-1',
  rackName: 'Rack 1',
  binLabel: 'B1',
  plate: null,
  orderNumber: 'WO-1',
  startsAt: '2026-12-11T09:00:00.000Z',
  time: '10:00',
  pickedAt,
});
const listOf = (...lines: PickingLineView[]): PickingListView => ({
  number: input.listNumber,
  date: '2026-12-11',
  kind: 'today',
  warehouseName: 'Hotel',
  lines,
  picked: lines.filter((l) => l.pickedAt).length,
});

const assignment = (over: Record<string, unknown> = {}) => ({
  id: 'a-1',
  assigned_at: new Date('2026-12-01T08:00:00Z'),
  tyre_set_id: 'set-1',
  workshop_order_id: 'order-1',
  tyre_set: {
    number: 'TS-1',
    label: 'Winter',
    status: 'IN_STORAGE',
    bin_label: 'B1',
    location_id: 'loc-1',
  },
  workshop_order: {
    order_number: 'WO-1',
    status: 'SCHEDULED',
    scheduled_start_at: new Date('2026-12-11T09:00:00Z'),
    vehicle: { plate: null },
  },
  ...over,
});

type Setup = {
  open: Mock;
  checkOut: Mock;
  tx: Record<string, any>;
  service: ScannerPickingWriteService;
};

function setup(
  options: {
    lock?: number;
    now?: unknown;
    events?: number;
    competitors?: unknown[];
  } = {},
): Setup {
  const open = vi.fn();
  const checkOut = vi.fn();
  const tx = {
    tyreSetOutboundAssignment: {
      updateMany: vi.fn().mockResolvedValue({ count: options.lock ?? 1 }),
      findFirst: vi
        .fn()
        .mockResolvedValue(
          options.now === undefined ? assignment() : options.now,
        ),
      findMany: vi
        .fn()
        .mockResolvedValue(
          options.competitors ?? [
            {
              id: 'x',
              tyre_set_id: 'set-1',
              workshop_order: { id: 'order-1', order_number: 'WO-1' },
            },
          ],
        ),
    },
    tyreSetEvent: { count: vi.fn().mockResolvedValue(options.events ?? 0) },
  };
  const prisma = {
    tyreSetOutboundAssignment: {
      findFirst: vi.fn().mockResolvedValue(assignment()),
    },
    site: { findFirst: vi.fn().mockResolvedValue({ time_zone: 'UTC' }) },
    storageLocation: {
      findMany: vi.fn().mockResolvedValue([{ id: 'loc-1', parent_id: null }]),
    },
  };
  const service = new ScannerPickingWriteService(
    prisma as never,
    { getTenantId: vi.fn().mockResolvedValue('tenant-1') } as never,
    { checkOut } as never,
    { open } as never,
  );
  return { open, checkOut, tx, service };
}

/** Runs the guard the service hands to the check-out against the fake transaction. */
const runGuard = (s: Setup): Promise<void> =>
  (s.checkOut.mock.calls[0][2] as TyreEventGuard)(s.tx as never);

describe('ScannerPickingWriteService (AUT-2443)', () => {
  it('checks the assigned set out with the order and returns the picked line', async () => {
    const s = setup();
    s.open
      .mockResolvedValueOnce(listOf(line()))
      .mockResolvedValueOnce(listOf(line('t')));
    s.checkOut.mockResolvedValue(undefined);

    const result = await s.service.pick(input, target);

    expect(result.pickedAt).toBe('t');
    expect(s.checkOut).toHaveBeenCalledTimes(1);
    expect(s.checkOut.mock.calls[0].slice(0, 2)).toEqual([
      'set-1',
      { workshopOrderId: 'order-1' },
    ]);
    await expect(runGuard(s)).resolves.toBeUndefined();
  });

  it('replays an already picked line without a second check-out', async () => {
    const s = setup();
    s.open.mockResolvedValue(listOf(line('t')));

    expect((await s.service.pick(input, target)).pickedAt).toBe('t');
    expect(s.checkOut).not.toHaveBeenCalled();
  });

  it('refuses a line that is not on the named list, or whose set number differs', async () => {
    const s = setup();
    s.open.mockResolvedValue(listOf());
    await expect(s.service.pick(input, target)).rejects.toMatchObject({
      soapStatusCode: 'A20604',
    });
    s.open.mockResolvedValue(listOf(line()));
    await expect(
      s.service.pick({ ...input, setNumber: 'TS-9' }, target),
    ).rejects.toMatchObject({ soapStatusCode: 'A20604' });
    expect(s.checkOut).not.toHaveBeenCalled();
  });

  it('returns the winner when a parallel scan took the set first, else the refresh prompt', async () => {
    const lost = setup();
    lost.open
      .mockResolvedValueOnce(listOf(line()))
      .mockResolvedValueOnce(listOf(line('t')));
    lost.checkOut.mockRejectedValue(
      new ConflictException({ code: 'TYRE_SET_STATE_CHANGED' }),
    );
    expect((await lost.service.pick(input, target)).pickedAt).toBe('t');

    const stale = setup();
    stale.open.mockResolvedValue(listOf(line()));
    stale.checkOut.mockRejectedValue(new ConflictException());
    await expect(stale.service.pick(input, target)).rejects.toMatchObject({
      soapStatusCode: 'A20604',
    });
  });

  it('does not swallow other failures', async () => {
    const s = setup();
    s.open.mockResolvedValue(listOf(line()));
    s.checkOut.mockRejectedValue(new Error('boom'));
    await expect(s.service.pick(input, target)).rejects.toThrow('boom');
  });

  it.each([
    ['the assignment was released', { lock: 0 }],
    ['the assignment vanished', { now: null }],
    [
      'the order is cancelled',
      {
        now: assignment({
          workshop_order: {
            order_number: 'WO-1',
            status: 'CANCELLED',
            scheduled_start_at: new Date('2026-12-11T09:00:00Z'),
            vehicle: { plate: null },
          },
        }),
      },
    ],
    [
      'the order moved to another day',
      {
        now: assignment({
          workshop_order: {
            order_number: 'WO-1',
            status: 'SCHEDULED',
            scheduled_start_at: new Date('2026-12-12T09:00:00Z'),
            vehicle: { plate: null },
          },
        }),
      },
    ],
    [
      'the set was relocated',
      {
        now: assignment({
          tyre_set: {
            number: 'TS-1',
            label: 'Winter',
            status: 'IN_STORAGE',
            bin_label: 'B1',
            location_id: 'loc-2',
          },
        }),
      },
    ],
    [
      'the set was taken out',
      {
        now: assignment({
          tyre_set: {
            number: 'TS-1',
            label: 'Winter',
            status: 'ON_VEHICLE',
            bin_label: 'B1',
            location_id: 'loc-1',
          },
        }),
      },
    ],
    [
      'another order claims the set',
      {
        competitors: [
          {
            id: 'a',
            tyre_set_id: 'set-1',
            workshop_order: { id: 'order-1', order_number: 'WO-1' },
          },
          {
            id: 'b',
            tyre_set_id: 'set-1',
            workshop_order: { id: 'order-2', order_number: 'WO-2' },
          },
        ],
      },
    ],
    ['an order-linked checkout already exists', { events: 1 }],
  ])('the commit guard refuses when %s', async (_name, options) => {
    const s = setup(options);
    s.open.mockResolvedValue(listOf(line()));
    s.checkOut.mockRejectedValue(new Error('stop'));
    await s.service.pick(input, target).catch(() => undefined);

    await expect(runGuard(s)).rejects.toMatchObject({
      soapStatusCode: 'A20604',
    });
  });
});
