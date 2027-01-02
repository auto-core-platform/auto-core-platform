import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import {
  PartsReservationStatus,
  PartsRequisitionStatus,
  Prisma,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  allocateStagedConsumption,
  deriveRequisitionStatus,
  isLineQuantityCovered,
  isPartLineBlockingCompletion,
  isTaskBlockedByParts,
  listBlockingPartLineIds,
  recomputeRequisitionStatus,
  sliceStatusAfterIssueChange,
  type ReservationSliceState,
  type TaskPartsGateLineState,
} from './parts-requisition.helpers.js';

const slice = (
  overrides: Partial<ReservationSliceState> = {},
): ReservationSliceState => ({
  status: PartsReservationStatus.OPEN,
  quantity: '4.000',
  quantity_consumed: '0.000',
  quantity_returned: '0.000',
  quantity_staged: '0.000',
  ...overrides,
});

describe('sliceStatusAfterIssueChange (AUT-4077)', () => {
  const after = (
    consumed: string,
    staged: string,
    extra: { purchase_order_item_id?: string; detached_at?: Date } = {},
  ) =>
    sliceStatusAfterIssueChange({
      ...slice({ quantity_consumed: consumed, quantity_staged: staged }),
      ...extra,
    });

  it('waits for the pick while something was never staged', () => {
    expect(after('1', '0')).toBe(PartsReservationStatus.OPEN);
    expect(after('1', '1')).toBe(PartsReservationStatus.OPEN);
  });

  it('waits on its purchase order, unless detached from it', () => {
    const order = { purchase_order_item_id: 'poi-1' };
    expect(after('1', '0', order)).toBe(PartsReservationStatus.ORDERED);
    expect(after('1', '0', { ...order, detached_at: new Date() })).toBe(
      PartsReservationStatus.OPEN,
    );
  });

  it('is STAGED with the whole rest in the tote and FULFILLED with all issued', () => {
    expect(after('1', '3')).toBe(PartsReservationStatus.STAGED);
    expect(after('4', '0')).toBe(PartsReservationStatus.FULFILLED);
  });
});

describe('isLineQuantityCovered (AUT-4077)', () => {
  const quantity = new Prisma.Decimal(3);

  it('counts issued and staged quantity of all slices', () => {
    expect(
      isLineQuantityCovered(quantity, [
        slice({ quantity_consumed: '1' }),
        slice({ quantity_staged: '2' }),
      ]),
    ).toBe(true);
    expect(
      isLineQuantityCovered(quantity, [slice({ quantity_consumed: '1' })]),
    ).toBe(false);
  });
});

describe('deriveRequisitionStatus', () => {
  it('keeps an empty sheet in DRAFT', () => {
    expect(deriveRequisitionStatus([])).toBe(PartsRequisitionStatus.DRAFT);
  });

  it('stays DRAFT while only the draft purchase order exists', () => {
    expect(deriveRequisitionStatus([slice()])).toBe(
      PartsRequisitionStatus.DRAFT,
    );
  });

  it('becomes ORDERED once a slice is on a sent purchase order', () => {
    expect(
      deriveRequisitionStatus([
        slice({ status: PartsReservationStatus.ORDERED }),
      ]),
    ).toBe(PartsRequisitionStatus.ORDERED);
  });

  it('completes when a fulfilled slice has no active commitment', () => {
    expect(
      deriveRequisitionStatus([
        slice({
          status: PartsReservationStatus.FULFILLED,
          quantity_consumed: '4.000',
        }),
      ]),
    ).toBe(PartsRequisitionStatus.COMPLETED);
  });

  it('completes a mixed fulfilled and cancelled sheet', () => {
    expect(
      deriveRequisitionStatus([
        slice({
          status: PartsReservationStatus.FULFILLED,
          quantity_consumed: '2.000',
        }),
        slice({ status: PartsReservationStatus.CANCELLED }),
      ]),
    ).toBe(PartsRequisitionStatus.COMPLETED);
  });

  it('cancels only when every slice is cancelled', () => {
    expect(
      deriveRequisitionStatus([
        slice({ status: PartsReservationStatus.CANCELLED }),
        slice({ status: PartsReservationStatus.CANCELLED }),
      ]),
    ).toBe(PartsRequisitionStatus.CANCELLED);
  });

  it('stays ORDERED while a fulfilled slice still has an active sibling', () => {
    expect(
      deriveRequisitionStatus([
        slice({
          status: PartsReservationStatus.FULFILLED,
          quantity_consumed: '2.000',
        }),
        slice({ status: PartsReservationStatus.OPEN }),
      ]),
    ).toBe(PartsRequisitionStatus.ORDERED);
  });
});

describe('allocateStagedConsumption', () => {
  it('allocates requested quantity FIFO across staged slices', () => {
    const allocations = allocateStagedConsumption(
      [
        {
          id: 'older',
          status: PartsReservationStatus.STAGED,
          quantity: '4',
          quantity_consumed: '0',
          quantity_returned: '0',
          quantity_staged: '1.5',
        },
        {
          id: 'newer',
          status: PartsReservationStatus.STAGED,
          quantity: '2',
          quantity_consumed: '0',
          quantity_returned: '0',
          quantity_staged: '2',
        },
      ],
      '2',
    );

    expect(allocations).toEqual([
      { reservationId: 'older', quantity: '1.5' },
      { reservationId: 'newer', quantity: '0.5' },
    ]);
  });

  it('rejects a request larger than all staged slices', () => {
    expect(() =>
      allocateStagedConsumption(
        [
          {
            id: 'staged',
            status: PartsReservationStatus.STAGED,
            quantity: '4',
            quantity_consumed: '0',
            quantity_returned: '0',
            quantity_staged: '1.5',
          },
        ],
        '1.501',
      ),
    ).toThrow(ConflictException);
  });
});

describe('isPartLineBlockingCompletion', () => {
  it('ignores free-text lines stuck at PENDING_PICK', () => {
    expect(
      isPartLineBlockingCompletion({
        catalog_item_id: null,
        part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      }),
    ).toBe(false);
  });

  it('blocks catalog-backed PENDING_PICK and STAGED lines', () => {
    expect(
      isPartLineBlockingCompletion({
        catalog_item_id: 'catalog-1',
        part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      }),
    ).toBe(true);
    expect(
      isPartLineBlockingCompletion({
        catalog_item_id: 'catalog-1',
        part_execution_status: WorkshopPartLineExecutionStatus.STAGED,
      }),
    ).toBe(true);
  });
});

describe('TaskPartsGateLineState', () => {
  // AUT-988: an optional catalog_item_id let callers drop the field and silently treat every line as free-text.
  it('requires catalog_item_id at type level', () => {
    type IsRequired<T, K extends keyof T> =
      Partial<Pick<T, K>> extends Pick<T, K> ? false : true;
    const catalogItemIdRequired: IsRequired<
      TaskPartsGateLineState,
      'catalog_item_id'
    > = true;
    expect(catalogItemIdRequired).toBe(true);
  });
});

describe('isTaskBlockedByParts', () => {
  it('ignores cancelled formula demand and fulfilled slices', () => {
    expect(
      isTaskBlockedByParts({
        lines: [
          {
            catalog_item_id: 'catalog-1',
            part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
          },
        ],
        reservations: [],
      }),
    ).toBe(false);
  });

  it('blocks only catalog-backed incomplete part lines when mixed with free-text', () => {
    expect(
      isTaskBlockedByParts({
        lines: [
          {
            catalog_item_id: null,
            part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
          },
          {
            catalog_item_id: 'catalog-1',
            part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
          },
        ],
        reservations: [],
      }),
    ).toBe(true);
    expect(
      isTaskBlockedByParts({
        lines: [
          {
            catalog_item_id: null,
            part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
          },
          {
            catalog_item_id: 'catalog-1',
            part_execution_status: WorkshopPartLineExecutionStatus.CONSUMED,
          },
        ],
        reservations: [],
      }),
    ).toBe(false);
  });
});

describe('recomputeRequisitionStatus', () => {
  it('does not modify terminal CANCELLED or COMPLETED requisitions', async () => {
    const mockTx = {
      partsRequisition: {
        findFirst: vi.fn(),
        updateMany: vi.fn(),
      },
      partsReservation: {
        findMany: vi.fn(),
      },
    } as any;

    // Terminal CANCELLED
    mockTx.partsRequisition.findFirst.mockResolvedValueOnce({
      status: PartsRequisitionStatus.CANCELLED,
    });
    await recomputeRequisitionStatus(mockTx, 'tenant-1', 'req-1');
    expect(mockTx.partsReservation.findMany).not.toHaveBeenCalled();
    expect(mockTx.partsRequisition.updateMany).not.toHaveBeenCalled();

    // Terminal COMPLETED
    mockTx.partsRequisition.findFirst.mockResolvedValueOnce({
      status: PartsRequisitionStatus.COMPLETED,
    });
    await recomputeRequisitionStatus(mockTx, 'tenant-1', 'req-2');
    expect(mockTx.partsReservation.findMany).not.toHaveBeenCalled();
    expect(mockTx.partsRequisition.updateMany).not.toHaveBeenCalled();
  });
});

describe('listBlockingPartLineIds', () => {
  it('names lines waiting for pick and lines with an active reservation, not consumed ones', () => {
    const ids = listBlockingPartLineIds(
      [
        {
          id: 'pending',
          catalog_item_id: 'c1',
          part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
        },
        {
          id: 'consumed',
          catalog_item_id: 'c2',
          part_execution_status: WorkshopPartLineExecutionStatus.CONSUMED,
        },
        {
          id: 'reserved',
          catalog_item_id: 'c3',
          part_execution_status: WorkshopPartLineExecutionStatus.CONSUMED,
        },
        {
          id: 'free-text',
          catalog_item_id: null,
          part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
        },
      ],
      [{ ...slice(), workshop_task_line_item_id: 'reserved' }],
    );
    expect([...ids].sort()).toEqual(['pending', 'reserved']);
  });

  it('is empty when nothing blocks completion', () => {
    expect(listBlockingPartLineIds([], []).size).toBe(0);
  });
});
