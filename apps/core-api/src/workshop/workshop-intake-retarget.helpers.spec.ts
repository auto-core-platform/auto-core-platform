import { describe, expect, it, vi } from 'vitest';
import { PartsReservationStatus } from '@prisma/client';
import {
  assertOrderRetargetingPrerequisites,
  buildWorkshopOrderRetargetData,
  releaseActiveOrderReservations,
} from './workshop-intake-retarget.helpers.js';

describe('releaseActiveOrderReservations', () => {
  function buildTx(ids: string[]) {
    const reservations = ids.map((id) => ({
      id,
      workshop_task_line_item_id: `line-${id}`,
      workshop_task_line_item: { workshop_task_id: 'task-1' },
    }));
    return {
      $queryRaw: vi.fn().mockResolvedValue([]),
      partsReservation: {
        findMany: vi.fn().mockResolvedValue(reservations),
      },
    } as any;
  }

  it('releases every open, ordered or staged reservation of the order to the return location', async () => {
    const tx = buildTx(['r-2', 'r-1']);
    const partsRequisitionService = {
      releaseReservation: vi.fn().mockResolvedValue(undefined),
    };

    await releaseActiveOrderReservations({
      tx,
      tenantId: 'tenant-1',
      orderId: 'wo-1',
      returnLocationId: 'loc-1',
      partsRequisitionService,
    });

    expect(tx.partsReservation.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        status: {
          in: [
            PartsReservationStatus.OPEN,
            PartsReservationStatus.ORDERED,
            PartsReservationStatus.STAGED,
          ],
        },
        workshop_task_line_item: {
          workshop_task: { workshop_order_id: 'wo-1' },
        },
      },
      select: {
        id: true,
        quantity_staged: true,
        location_id: true,
        workshop_task_line_item_id: true,
        workshop_task_line_item: {
          select: { catalog_item_id: true, workshop_task_id: true },
        },
      },
    });
    // Tasks, lines and reservations of all releases are locked before the first one.
    expect(tx.$queryRaw).toHaveBeenCalledTimes(3);
    expect(tx.$queryRaw.mock.invocationCallOrder[2]).toBeLessThan(
      partsRequisitionService.releaseReservation.mock.invocationCallOrder[0],
    );
    expect(partsRequisitionService.releaseReservation).toHaveBeenNthCalledWith(
      1,
      'r-2',
      { returnLocationId: 'loc-1' },
      tx,
    );
    expect(partsRequisitionService.releaseReservation).toHaveBeenNthCalledWith(
      2,
      'r-1',
      { returnLocationId: 'loc-1' },
      tx,
    );
  });

  it('releases without a return location when the order has none', async () => {
    const tx = buildTx(['r-1']);
    const partsRequisitionService = { releaseReservation: vi.fn() };

    await releaseActiveOrderReservations({
      tx,
      tenantId: 'tenant-1',
      orderId: 'wo-1',
      returnLocationId: null,
      partsRequisitionService,
    });

    expect(partsRequisitionService.releaseReservation).toHaveBeenCalledWith(
      'r-1',
      {},
      tx,
    );
  });

  it('does nothing when the order holds no active reservations', async () => {
    const tx = buildTx([]);
    const partsRequisitionService = { releaseReservation: vi.fn() };

    await releaseActiveOrderReservations({
      tx,
      tenantId: 'tenant-1',
      orderId: 'wo-1',
      returnLocationId: 'loc-1',
      partsRequisitionService,
    });

    expect(partsRequisitionService.releaseReservation).not.toHaveBeenCalled();
  });

  it('returns staged reservations to their active origin bin when no override is passed (site retarget)', async () => {
    const tx = {
      partsReservation: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'r-staged',
            quantity_staged: 2,
            location_id: 'bin-origin',
            workshop_task_line_item: { catalog_item_id: 'cat-1' },
          },
        ]),
      },
      storageLocation: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'bin-origin',
          code: 'A-01',
          name: 'Regal A, Fach 01',
        }),
      },
    } as any;
    const partsRequisitionService = { releaseReservation: vi.fn() };

    await releaseActiveOrderReservations({
      tx,
      tenantId: 'tenant-1',
      siteId: 'site-1',
      orderId: 'wo-1',
      returnLocationId: null,
      partsRequisitionService,
    });

    expect(partsRequisitionService.releaseReservation).toHaveBeenCalledWith(
      'r-staged',
      { returnLocationId: 'bin-origin' },
      tx,
    );
  });
});

describe('buildWorkshopOrderRetargetData', () => {
  const existing = {
    reported_issue: 'Brakes',
    notes: null,
    mechanic_id: 'm-1',
    scheduled_start_at: new Date('2026-10-20T08:00:00Z'),
    scheduled_end_at: new Date('2026-10-20T10:00:00Z'),
  };

  it('moves the order to the target site and bay, clears staging and parses the dto dates', () => {
    const data = buildWorkshopOrderRetargetData(existing, {
      siteId: 'site-2',
      bayId: 'bay-2',
      scheduledStartAt: '2026-10-21T08:00:00.000Z',
      scheduledEndAt: '2026-10-21T10:00:00.000Z',
    });

    expect(data).toEqual(
      expect.objectContaining({
        site_id: 'site-2',
        bay_id: 'bay-2',
        staging_location_id: null,
        scheduled_start_at: new Date('2026-10-21T08:00:00.000Z'),
        scheduled_end_at: new Date('2026-10-21T10:00:00.000Z'),
      }),
    );
  });

  it('keeps the existing mechanic and schedule when the dto omits them', () => {
    const data = buildWorkshopOrderRetargetData(existing, {
      siteId: 'site-2',
      bayId: 'bay-2',
    });

    expect(data).toEqual(
      expect.objectContaining({
        mechanic_id: 'm-1',
        scheduled_start_at: existing.scheduled_start_at,
        scheduled_end_at: existing.scheduled_end_at,
      }),
    );
  });
});

describe('assertOrderRetargetingPrerequisites window (AUT-2514)', () => {
  const existing = {
    status: 'SCHEDULED',
    scheduled_start_at: new Date('2026-12-21T07:00:00Z'),
    scheduled_end_at: new Date('2026-12-21T09:00:00Z'),
  };

  function run(dto: Record<string, string>) {
    return assertOrderRetargetingPrerequisites({
      prisma: {} as any,
      tenantContext: {} as any,
      tenantId: 't-1',
      existing: existing as any,
      dto: { siteId: 'site-2', bayId: 'bay-2', ...dto },
    });
  }

  it.each([
    [
      'year 9999',
      {
        scheduledStartAt: '9999-12-21T08:00:00Z',
        scheduledEndAt: '9999-12-21T10:00:00Z',
      },
      'WORKSHOP_DATE_OUT_OF_RANGE',
    ],
    [
      'a window over 14 days',
      { scheduledEndAt: '2027-02-01T09:00:00Z' },
      'WORKSHOP_DURATION_TOO_LONG',
    ],
    [
      'an end before the start',
      { scheduledEndAt: '2026-12-21T06:00:00Z' },
      'WORKSHOP_SCHEDULE_END_BEFORE_START',
    ],
  ])('rejects a site change with %s', async (_label, dto, code) => {
    await expect(run(dto)).rejects.toMatchObject({
      response: { code },
    });
  });
});
