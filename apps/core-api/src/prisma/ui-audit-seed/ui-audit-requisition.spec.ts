import { describe, expect, it, vi } from 'vitest';
import { PartsReservationStatus, PurchaseOrderStatus } from '@prisma/client';
import { PartsRequisitionService } from '../../parts-requisition/parts-requisition.service.js';
import { PurchaseService } from '../../purchase/purchase.service.js';
import type { UiAuditSeedContext } from './ui-audit-context.js';
import { toteCodes } from './ui-audit-picking.js';
import {
  UI_AUDIT_REQUISITION_ORDER,
  seedUiAuditRequisitionOrder,
} from './ui-audit-requisition.js';

type Reservation = {
  id: string;
  status: PartsReservationStatus;
  requisition_line: { requisition_id: string } | null;
  purchase_order_item: {
    purchase_order: {
      id: string;
      status: PurchaseOrderStatus;
      order_number: string;
    };
  } | null;
} | null;

const po = (status: PurchaseOrderStatus) => ({
  id: 'po-1',
  status,
  order_number: 'PO-1',
});
const reservation = (
  status: PartsReservationStatus,
  order: ReturnType<typeof po> | null,
): Reservation => ({
  id: 'res-1',
  status,
  requisition_line: { requisition_id: 'req-1' },
  purchase_order_item: order ? { purchase_order: order } : null,
});

function build(states: Reservation[], openLine: { id: string } | null = null) {
  const found = [...states];
  const prisma = {
    catalogItem: {
      findFirst: vi.fn().mockResolvedValue({ id: 'cat-1', brand_id: null }),
      findFirstOrThrow: vi
        .fn()
        .mockResolvedValue({ sku: 'S', name: 'N', retail_price: 1 }),
    },
    vendor: { findFirst: vi.fn().mockResolvedValue({ id: 'vendor-1' }) },
    partsReservation: {
      findFirst: vi.fn(() =>
        Promise.resolve(found.length > 1 ? found.shift() : found[0]),
      ),
    },
    workshopOrder: {
      findFirstOrThrow: vi.fn().mockResolvedValue({
        order_number: 'WO-11',
        staging_location_id: 'tote-1',
        vehicle: { make_brand_id: 5 },
        tasks: [{ id: 'task-1' }],
      }),
    },
    workshopTaskLineItem: {
      findFirst: vi.fn().mockResolvedValue(openLine),
      create: vi.fn().mockReturnValue('create'),
    },
    workshopTask: { updateMany: vi.fn().mockReturnValue('update') },
    $transaction: vi.fn().mockResolvedValue([{ id: 'line-new' }, {}]),
  };
  const requisitions = {
    createRequisitionSheet: vi.fn().mockResolvedValue({ id: 'req-1' }),
    createPurchaseOrderForRequisition: vi
      .fn()
      .mockResolvedValue(po(PurchaseOrderStatus.DRAFT)),
  };
  const purchases = { markAsSent: vi.fn().mockResolvedValue({}) };
  const log = vi.fn();
  const ctx = {
    tenantId: 't1',
    sites: { main: 's1' },
    log,
    prisma,
    app: {
      get: (token: unknown) =>
        token === PartsRequisitionService ? requisitions : purchases,
    },
  } as unknown as UiAuditSeedContext;
  return { ctx, prisma, requisitions, purchases, log };
}

const ORDER_IDS = { [UI_AUDIT_REQUISITION_ORDER.orderKey]: 'order-11' };
const ORDERED = PartsReservationStatus.ORDERED;
const OPEN = PartsReservationStatus.OPEN;

describe('ui-audit-requisition', () => {
  it('falls back to a tote the picking step creates', () => {
    expect(toteCodes('main')).toContain(
      UI_AUDIT_REQUISITION_ORDER.fallbackToteCode,
    );
  });

  it('skips and creates nothing when the reservation is ORDERED on a SENT order', async () => {
    const h = build([reservation(ORDERED, po(PurchaseOrderStatus.SENT))]);
    await seedUiAuditRequisitionOrder(h.ctx, ORDER_IDS);
    expect(h.log).toHaveBeenCalledWith('requisition: already present, skipped');
    expect(h.prisma.workshopTaskLineItem.create).not.toHaveBeenCalled();
    expect(h.requisitions.createRequisitionSheet).not.toHaveBeenCalled();
    expect(
      h.requisitions.createPurchaseOrderForRequisition,
    ).not.toHaveBeenCalled();
    expect(h.purchases.markAsSent).not.toHaveBeenCalled();
  });

  it('creates line, requisition, order and sends it on an empty database', async () => {
    const h = build([
      null,
      reservation(OPEN, null),
      reservation(ORDERED, po(PurchaseOrderStatus.SENT)),
    ]);
    await seedUiAuditRequisitionOrder(h.ctx, ORDER_IDS);
    expect(h.prisma.workshopTaskLineItem.create).toHaveBeenCalledTimes(1);
    expect(h.requisitions.createRequisitionSheet).toHaveBeenCalledTimes(1);
    expect(
      h.requisitions.createPurchaseOrderForRequisition,
    ).toHaveBeenCalledTimes(1);
    expect(h.purchases.markAsSent).toHaveBeenCalledWith('po-1');
  });

  it('resumes: reservation without order only creates and sends the order', async () => {
    const h = build([
      reservation(OPEN, null),
      reservation(ORDERED, po(PurchaseOrderStatus.SENT)),
    ]);
    await seedUiAuditRequisitionOrder(h.ctx, ORDER_IDS);
    expect(h.requisitions.createRequisitionSheet).not.toHaveBeenCalled();
    expect(h.prisma.workshopTaskLineItem.create).not.toHaveBeenCalled();
    expect(
      h.requisitions.createPurchaseOrderForRequisition,
    ).toHaveBeenCalledTimes(1);
    expect(h.purchases.markAsSent).toHaveBeenCalledTimes(1);
  });

  it('resumes: a DRAFT order is only sent', async () => {
    const h = build([
      reservation(ORDERED, po(PurchaseOrderStatus.DRAFT)),
      reservation(ORDERED, po(PurchaseOrderStatus.SENT)),
    ]);
    await seedUiAuditRequisitionOrder(h.ctx, ORDER_IDS);
    expect(
      h.requisitions.createPurchaseOrderForRequisition,
    ).not.toHaveBeenCalled();
    expect(h.purchases.markAsSent).toHaveBeenCalledWith('po-1');
  });

  it('reuses an unreserved line left by an interrupted run', async () => {
    const h = build(
      [
        null,
        reservation(OPEN, null),
        reservation(ORDERED, po(PurchaseOrderStatus.SENT)),
      ],
      { id: 'line-old' },
    );
    h.requisitions.createRequisitionSheet.mockImplementation(() =>
      Promise.resolve({ id: 'req-1' }),
    );
    // after the sheet exists the reservation is OPEN without an order, then complete
    await expect(
      seedUiAuditRequisitionOrder(h.ctx, ORDER_IDS),
    ).resolves.toBeUndefined();
    expect(h.prisma.workshopTaskLineItem.create).not.toHaveBeenCalled();
    expect(h.requisitions.createRequisitionSheet).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({ workshopTaskLineItemId: 'line-old' }),
        ],
      }),
    );
  });
});
