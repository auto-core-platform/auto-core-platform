import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  PartsReservationKind,
  PartsReservationStatus,
  PartsRequisitionStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  assertBackOfficeAccess,
  executeCreateOnHandReservation,
  fetchShortages,
  incrementTaskVersions,
  loadRequisitionResponse,
  ZERO,
} from './parts-requisition-lifecycle.helpers.js';

const tenantId = 'tenant-char';
const siteId = 'site-char';
const lineId = 'line-char';
const taskId = 'task-char';
const locationId = 'loc-char';
const stockId = 'stock-char';

describe('parts-requisition-lifecycle characterization', () => {
  describe('assertBackOfficeAccess', () => {
    it('allows non-TECH roles', () => {
      const tenantContext = {
        getAuthenticatedUser: () => ({ role: 'ADMIN' }),
      } as TenantContextService;
      expect(() => assertBackOfficeAccess(tenantContext)).not.toThrow();
    });

    it('rejects TECH role sessions', () => {
      const tenantContext = {
        getAuthenticatedUser: () => ({ role: 'TECH' }),
      } as TenantContextService;
      expect(() => assertBackOfficeAccess(tenantContext)).toThrow(
        ForbiddenException,
      );
    });
  });

  describe('incrementTaskVersions', () => {
    it('increments line_items_version for all task ids', async () => {
      const tx = {
        workshopTask: {
          updateMany: vi.fn().mockResolvedValue({ count: 2 }),
        },
      } as any;

      await incrementTaskVersions(tx, tenantId, ['t-1', 't-2']);
      expect(tx.workshopTask.updateMany).toHaveBeenCalledWith({
        where: { tenant_id: tenantId, id: { in: ['t-1', 't-2'] } },
        data: { line_items_version: { increment: 1 } },
      });
    });

    it('no-ops when task id list is empty', async () => {
      const tx = {
        workshopTask: { updateMany: vi.fn() },
      } as any;
      await incrementTaskVersions(tx, tenantId, []);
      expect(tx.workshopTask.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('loadRequisitionResponse', () => {
    it('throws NotFoundException when requisition is missing', async () => {
      const tx = {
        partsRequisition: {
          findFirst: vi.fn().mockResolvedValue(null),
        },
      } as any;

      await expect(
        loadRequisitionResponse(tx, tenantId, 'missing-req'),
      ).rejects.toThrow(NotFoundException);
    });

    it('maps loaded requisition through toRequisitionResponse', async () => {
      const now = new Date();
      const tx = {
        partsRequisition: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'req-1',
            tenant_id: tenantId,
            vehicle_make_brand_id: 3,
            status: PartsRequisitionStatus.DRAFT,
            createdAt: now,
            updatedAt: now,
            lines: [],
          }),
        },
      } as any;

      const response = await loadRequisitionResponse(tx, tenantId, 'req-1');
      expect(response.id).toBe('req-1');
      expect(response.tenantId).toBe(tenantId);
      expect(response.lines).toEqual([]);
    });
  });

  describe('fetchShortages', () => {
    it('returns only lines with positive shortage and meta totals', async () => {
      const prisma = {
        workshopTaskLineItem: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'line-short',
              workshop_task_id: 'task-1',
              item_no: 'P-1',
              description: 'Widget',
              quantity: new Prisma.Decimal(5),
              catalog_item_id: 'cat-1',
              catalog_item: { cost_price: new Prisma.Decimal('3.5') },
              parts_reservations: [
                {
                  quantity: new Prisma.Decimal(1),
                  quantity_consumed: ZERO,
                  quantity_staged: ZERO,
                  quantity_returned: ZERO,
                  status: PartsReservationStatus.OPEN,
                },
              ],
              workshop_task: {
                id: 'task-1',
                workshop_order: {
                  id: 'order-1',
                  order_number: 'WO-9',
                  site_id: siteId,
                  scheduled_start_at: null,
                  vehicle: { make: 'Audi', make_brand_id: 7, plate: 'W-1' },
                  customer: {
                    type: 'PRIVATE',
                    first_name: 'Eva',
                    last_name: 'Berger',
                    company_name: null,
                  },
                },
              },
            },
            {
              id: 'line-covered',
              workshop_task_id: 'task-2',
              item_no: 'P-2',
              description: 'Bolt',
              quantity: new Prisma.Decimal(2),
              catalog_item_id: null,
              catalog_item: null,
              parts_reservations: [
                {
                  quantity: new Prisma.Decimal(2),
                  quantity_consumed: ZERO,
                  quantity_staged: ZERO,
                  quantity_returned: ZERO,
                  status: PartsReservationStatus.OPEN,
                },
              ],
              workshop_task: {
                id: 'task-2',
                workshop_order: {
                  id: 'order-2',
                  order_number: 'WO-10',
                  site_id: siteId,
                  scheduled_start_at: null,
                  vehicle: { make: 'Audi', make_brand_id: 7, plate: 'W-1' },
                },
              },
            },
          ]),
        },
        inventoryStock: { findMany: vi.fn().mockResolvedValue([]) },
        purchaseOrderItem: { findMany: vi.fn().mockResolvedValue([]) },
        site: { findMany: vi.fn().mockResolvedValue([]) },
        stockTransferLine: { findMany: vi.fn().mockResolvedValue([]) },
        vendorArticle: { findMany: vi.fn().mockResolvedValue([]) },
      } as any;
      const atpService = { sumAtp: vi.fn() } as any;

      const result = await fetchShortages(
        prisma,
        tenantId,
        siteId,
        {},
        atpService,
      );
      expect(result.data).toHaveLength(1);
      expect(result.data[0]?.workshopTaskLineItemId).toBe('line-short');
      expect(result.data[0]?.shortageQuantity).toBe('4');
      expect(result.data[0]?.customerName).toBe('Eva Berger');
      expect(result.meta.total).toBe(1);
      expect(result.meta.pageSize).toBe(1);
    });
  });

  describe('fetchShortages status filter', () => {
    it('keeps lines without execution status and excludes only CANCELLED', async () => {
      const findMany = vi.fn().mockResolvedValue([]);
      const prisma = { workshopTaskLineItem: { findMany } } as any;

      await fetchShortages(prisma, tenantId, siteId, {}, {
        sumAtp: vi.fn(),
      } as any);

      const where = findMany.mock.calls[0][0].where;
      expect(where.tenant_id).toBe(tenantId);
      expect(where.workshop_task.workshop_order.site_id).toBe(siteId);
      expect(where.part_execution_status).toBeUndefined();
      expect(where.OR).toEqual([
        { part_execution_status: null },
        { part_execution_status: { not: 'CANCELLED' } },
      ]);
    });
  });

  describe('executeCreateOnHandReservation', () => {
    it('reserves stock and creates an OPEN on-hand slice', async () => {
      const line = {
        id: lineId,
        workshop_task_id: taskId,
        catalog_item_id: 'cat-1',
        quantity: new Prisma.Decimal(10),
      };
      const tx = {
        workshopTaskLineItem: {
          findFirst: vi.fn().mockResolvedValue(line),
        },
        storageLocation: {
          findFirst: vi.fn().mockResolvedValue({
            id: locationId,
            site_id: siteId,
          }),
        },
        partsReservation: {
          findMany: vi.fn().mockResolvedValue([]),
          create: vi.fn().mockResolvedValue({
            id: 'res-new',
            tenant_id: tenantId,
            workshop_task_line_item_id: lineId,
            quantity: new Prisma.Decimal(2),
            quantity_consumed: ZERO,
            quantity_staged: ZERO,
            quantity_returned: ZERO,
            kind: PartsReservationKind.ON_HAND,
            status: PartsReservationStatus.OPEN,
            location_id: locationId,
            createdAt: new Date(),
            updatedAt: new Date(),
          }),
        },
        inventoryStock: {
          findFirst: vi.fn().mockResolvedValue({
            id: stockId,
            site_id: siteId,
          }),
        },
        workshopTask: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        $queryRaw: vi.fn().mockResolvedValue([]),
      } as any;
      const atpService = {
        reserveOnHand: vi.fn().mockResolvedValue(undefined),
      } as any;

      const result = await executeCreateOnHandReservation(
        tx,
        tenantId,
        siteId,
        {
          workshopTaskLineItemId: lineId,
          quantity: 2,
          locationId,
        },
        atpService,
      );

      expect(atpService.reserveOnHand).toHaveBeenCalledWith(
        { stockId, quantity: new Prisma.Decimal(2) },
        tx,
      );
      expect(result.quantity).toBe('2');
      expect(tx.workshopTaskLineItem.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: lineId,
            tenant_id: tenantId,
            type: WorkshopLineItemType.PART,
            workshop_task: expect.objectContaining({
              workshop_order: expect.objectContaining({
                site_id: siteId,
                status: {
                  in: [
                    WorkshopOrderStatus.SCHEDULED,
                    WorkshopOrderStatus.INTAKE,
                    WorkshopOrderStatus.IN_PROGRESS,
                  ],
                },
              }),
            }),
          }),
        }),
      );
    });
  });
});
