import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
} from '@prisma/client';
import {
  recordAssignment,
  undoPartRequestAssignment,
} from './workshop-part-request-undo.js';
import { WorkshopPartRequestsService } from './workshop-part-requests.service.js';

const zero = new Prisma.Decimal(0);
const scope = { tenantId: 'tenant-1', siteId: 'site-1', lineItemId: 'li-1' };

const before = {
  item_no: '',
  description: 'Verschleißwarnkontakt',
  requested_text: null,
  part_execution_status: 'REQUESTED' as const,
  line_kind: null,
  pick_excluded: false,
  unit_price: '0',
  line_discount_type: null,
  line_discount_value: null,
  price_source: null,
  price_group_code: null,
  price_rule_id: null,
  price_rule_name: null,
  priced_at: null,
};

function slice(overrides: Record<string, unknown> = {}) {
  return {
    id: 'res-1',
    kind: PartsReservationKind.ON_HAND,
    status: PartsReservationStatus.OPEN,
    quantity: new Prisma.Decimal(1),
    quantity_received: zero,
    quantity_consumed: zero,
    quantity_staged: zero,
    quantity_returned: zero,
    location_id: 'bin-a',
    createdAt: new Date(),
    ...overrides,
  };
}

function makeTx() {
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    auditLog: {
      create: vi.fn(),
      findFirst: vi.fn().mockResolvedValue({
        before,
        after: { catalog_item_id: 'c-1', core_line_ids: ['core-1'] },
      }),
    },
    invoiceItem: { findFirst: vi.fn().mockResolvedValue(null) },
    workshopTaskLineItem: {
      findFirst: vi.fn().mockResolvedValue({ workshop_task_id: 't-1' }),
      findFirstOrThrow: vi.fn().mockResolvedValue({
        catalog_item_id: 'c-1',
        quantity: new Prisma.Decimal(1),
        part_execution_status: 'PENDING_PICK',
        workshop_task: {
          workshop_order_id: 'wo-1',
          workshop_order: { status: 'IN_PROGRESS' },
        },
      }),
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    workshopTask: { updateMany: vi.fn() },
    catalogItem: { findFirst: vi.fn() },
    partsReservation: {
      findMany: vi.fn().mockResolvedValue([slice()]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    inventoryStock: {
      findFirst: vi.fn().mockResolvedValue({ id: 'stock-1' }),
    },
  };
}

const atp = { releaseOnHand: vi.fn() };
const undo = (tx: ReturnType<typeof makeTx>) =>
  undoPartRequestAssignment(tx as never, atp as never, scope);

describe('undoPartRequestAssignment (AUT-4110)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('restores the request, releases the reservation and removes the added core line', async () => {
    const tx = makeTx();
    await expect(undo(tx)).resolves.toBe('wo-1');

    expect(atp.releaseOnHand).toHaveBeenCalledWith(
      { stockId: 'stock-1', quantity: new Prisma.Decimal(1) },
      tx,
    );
    expect(tx.workshopTaskLineItem.deleteMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        linked_line_id: 'li-1',
        id: { in: ['core-1'] },
      },
    });
    expect(tx.workshopTaskLineItem.updateMany.mock.calls[0][0].data).toEqual({
      ...before,
      catalog_item_id: null,
    });
    expect(tx.workshopTask.updateMany).toHaveBeenCalled();
  });

  it.each([
    ['staged', slice({ quantity_staged: new Prisma.Decimal(1) })],
    ['issued', slice({ quantity_consumed: new Prisma.Decimal(1) })],
    ['ordered', slice({ kind: PartsReservationKind.REQUISITION })],
  ])('refuses once the part is %s', async (_state, reservation) => {
    const tx = makeTx();
    tx.partsReservation.findMany.mockResolvedValue([reservation]);
    await expect(undo(tx)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
  });

  it('gives an advisor free-text line back without a status and with its own price (AUT-4089)', async () => {
    const tx = makeTx();
    const advisorLine = {
      ...before,
      part_execution_status: null,
      unit_price: '42.5',
      pick_excluded: true,
    };
    tx.auditLog.findFirst.mockResolvedValue({
      before: advisorLine,
      after: { catalog_item_id: 'c-1', core_line_ids: [] },
    });
    await undo(tx);
    expect(tx.workshopTaskLineItem.updateMany.mock.calls[0][0].data).toEqual({
      ...advisorLine,
      catalog_item_id: null,
    });
  });

  it('refuses without a recorded assignment', async () => {
    const tx = makeTx();
    tx.auditLog.findFirst.mockResolvedValue(null);
    await expect(undo(tx)).rejects.toBeInstanceOf(ConflictException);
  });

  it('reports a line of another tenant or site as not found', async () => {
    const tx = makeTx();
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(null);
    await expect(undo(tx)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('records the previous columns and only the core lines the assignment added', async () => {
    const tx = makeTx();
    tx.workshopTaskLineItem.findMany.mockResolvedValue([
      { id: 'manual' },
      { id: 'core-1' },
    ]);
    await recordAssignment(tx as never, {
      tenantId: 'tenant-1',
      lineItemId: 'li-1',
      catalogItemId: 'c-1',
      before: { ...before, unit_price: new Prisma.Decimal('4.5') },
      coreLineIdsBefore: ['manual'],
    });
    expect(tx.auditLog.create.mock.calls[0][0].data).toMatchObject({
      source: 'workshop-part-request-assign',
      before: { ...before, unit_price: '4.5' },
      after: { catalog_item_id: 'c-1', core_line_ids: ['core-1'] },
    });
  });

  it.each(['TECH', 'ACCOUNTING'])('refuses role %s', async (role) => {
    const service = new WorkshopPartRequestsService(
      {} as never,
      { getAuthenticatedUser: () => ({ role }) } as never,
      {} as never,
      {} as never,
    );
    await expect(service.undoAssign('li-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
