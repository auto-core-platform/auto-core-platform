import { pricedCatalogRows } from '../parts-pricing/parts-pricing.spec.support.js';
import {
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, WorkshopPartLineExecutionStatus } from '@prisma/client';
import { WorkshopPartRequestsService } from './workshop-part-requests.service.js';

describe('WorkshopPartRequestsService', () => {
  const tx = {
    auditLog: { create: jest.fn(), findFirst: jest.fn() },
    invoiceItem: { findFirst: jest.fn() },
    workshopTaskLineItem: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      findFirstOrThrow: jest.fn(),
      deleteMany: jest.fn(),
      updateMany: jest.fn(),
    },
    workshopTask: { updateMany: jest.fn() },
    workshopOrder: { findFirst: jest.fn().mockResolvedValue(null) },
    catalogItem: {
      findFirst: jest.fn(),
      findMany: jest.fn((args?: { where?: { id?: { in?: string[] } } }) =>
        Promise.resolve(pricedCatalogRows(args?.where, '12.50')),
      ),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
    partsReservation: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'res-1' }),
    },
    inventoryStock: { findMany: jest.fn() },
    catalogItemDefaultLocation: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const atp = { reserveOnHand: jest.fn().mockResolvedValue(undefined) };
  const prisma = {
    workshopTaskLineItem: { findMany: jest.fn() },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const tenantContext = {
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: jest.fn(),
  };
  const siteContext = { getSiteId: jest.fn().mockResolvedValue('site-1') };
  let service: WorkshopPartRequestsService;

  beforeEach(() => {
    jest.clearAllMocks();
    tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'ADMIN' });
    service = new WorkshopPartRequestsService(
      prisma as never,
      tenantContext as never,
      siteContext as never,
      atp as never,
    );
  });

  it('lists open requests scoped to tenant and site with mechanic and time', async () => {
    const createdAt = new Date('2026-03-01T08:00:00.000Z');
    prisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'li-1',
        item_no: 'WB-1009-BOS',
        description: 'Wischerblatt',
        quantity: new Prisma.Decimal(1),
        createdAt,
        updatedAt: createdAt,
        part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED,
        workshop_task: {
          id: 't-1',
          title: '§57a',
          mechanic: { name: 'Lukas Hofer' },
          workshop_order: {
            id: 'wo-1',
            order_number: 'WO-2026-0003',
            vehicle: { make: 'VW', model: 'Golf', plate: 'W-123AB' },
            mechanic: null,
          },
        },
      },
    ]);

    const result = await service.list();

    const where = prisma.workshopTaskLineItem.findMany.mock.calls[0][0].where;
    expect(where.tenant_id).toBe('tenant-1');
    expect(where.OR).toEqual([
      { part_execution_status: null },
      { part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED },
    ]);
    expect(where.pick_excluded).toBe(false);
    expect(where.workshop_task.workshop_order.site_id).toBe('site-1');
    expect(result.data).toEqual([
      {
        lineItemId: 'li-1',
        orderId: 'wo-1',
        orderNumber: 'WO-2026-0003',
        vehicleName: 'VW Golf',
        plate: 'W-123AB',
        taskId: 't-1',
        taskTitle: '§57a',
        itemNo: 'WB-1009-BOS',
        description: 'Wischerblatt',
        qty: 1,
        mechanicName: 'Lukas Hofer',
        requestedAt: createdAt.toISOString(),
        status: 'REQUESTED',
        cancelledAt: null,
        source: 'MECHANIC',
      },
    ]);
  });

  it('lists requests cancelled within the last 7 days for the cancelled filter', async () => {
    const cancelledAt = new Date();
    prisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'li-9',
        item_no: 'WB-1',
        description: 'Wischerblatt',
        quantity: new Prisma.Decimal(2),
        createdAt: new Date('2026-03-01T08:00:00.000Z'),
        updatedAt: cancelledAt,
        part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
        workshop_task: {
          id: 't-1',
          title: '§57a',
          mechanic: null,
          workshop_order: { id: 'wo-1', order_number: 'WO-1', mechanic: null },
        },
      },
    ]);

    const result = await service.list('cancelled');

    const where = prisma.workshopTaskLineItem.findMany.mock.calls[0][0].where;
    expect(where.part_execution_status).toBe(
      WorkshopPartLineExecutionStatus.CANCELLED,
    );
    const sinceMs = (where.updatedAt.gte as Date).getTime();
    expect(Date.now() - sinceMs).toBeGreaterThan(6.9 * 24 * 3600 * 1000);
    expect(Date.now() - sinceMs).toBeLessThan(7.1 * 24 * 3600 * 1000);
    expect(result.data[0]).toMatchObject({
      status: 'CANCELLED',
      cancelledAt: cancelledAt.toISOString(),
    });
  });

  it('lists a free-text line of the service advisor with its source (AUT-4089)', async () => {
    const createdAt = new Date('2026-03-01T08:00:00.000Z');
    prisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'li-2',
        item_no: '',
        description: 'Keilriemen laut Muster',
        quantity: new Prisma.Decimal(1),
        createdAt,
        updatedAt: createdAt,
        part_execution_status: null,
        workshop_task: {
          id: 't-1',
          title: 'Service',
          mechanic: null,
          workshop_order: { id: 'wo-1', order_number: 'WO-1', mechanic: null },
        },
      },
    ]);

    const result = await service.list();

    expect(result.data[0]).toMatchObject({
      source: 'SERVICE_ADVISOR',
      status: 'REQUESTED',
    });
    const where = prisma.workshopTaskLineItem.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      tenant_id: 'tenant-1',
      catalog_item_id: null,
      standard_fee_id: null,
      workshop_task: {
        workshop_order: {
          status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
        },
      },
    });
  });

  describe('setPickExclusion (AUT-4089)', () => {
    const line = { id: 'li-2', description: 'Klima', workshop_task_id: 't-1' };

    it.each([true, false])(
      'stores excluded=%s on an advisor line, scoped to tenant and site, with audit',
      async (excluded) => {
        tx.workshopTaskLineItem.findFirst.mockResolvedValue(line);
        tx.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 1 });

        await expect(
          service.setPickExclusion('li-2', excluded),
        ).resolves.toEqual({ id: 'li-2', pickExcluded: excluded });

        expect(
          tx.workshopTaskLineItem.findFirst.mock.calls[0][0].where,
        ).toMatchObject({
          tenant_id: 'tenant-1',
          workshop_task: { workshop_order: { site_id: 'site-1' } },
        });
        expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
          where: {
            id: 'li-2',
            tenant_id: 'tenant-1',
            catalog_item_id: null,
            part_execution_status: null,
          },
          data: { pick_excluded: excluded },
        });
        expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
      },
    );

    it('refuses a mechanic request or catalog line', async () => {
      tx.workshopTaskLineItem.findFirst.mockResolvedValue(line);
      tx.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.setPickExclusion('li-2', true),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(tx.auditLog.create).not.toHaveBeenCalled();
    });

    it('returns 404 for a line of another tenant or site', async () => {
      tx.workshopTaskLineItem.findFirst.mockResolvedValue(null);
      await expect(
        service.setPickExclusion('li-x', true),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it.each(['TECH', 'ACCOUNTING'])(
      'refuses role %s with 403',
      async (role) => {
        tenantContext.getAuthenticatedUser.mockReturnValue({ role });
        await expect(
          service.setPickExclusion('li-2', true),
        ).rejects.toBeInstanceOf(ForbiddenException);
      },
    );
  });

  it('returns an empty list when nothing is requested', async () => {
    prisma.workshopTaskLineItem.findMany.mockResolvedValue([]);
    await expect(service.list()).resolves.toEqual({ data: [] });
  });

  it.each(['TECH', 'ACCOUNTING'])(
    'refuses list and assign for role %s',
    async (role) => {
      tenantContext.getAuthenticatedUser.mockReturnValue({ role });
      await expect(service.list()).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.assign('li-1', { catalogItemId: 'c-1' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );

  const requestedLine = {
    id: 'li-1',
    workshop_task_id: 't-1',
    description: 'Kennzeichenhalter vorne',
    requested_text: null,
    part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED,
    catalog_item_id: null,
    workshop_task: {
      workshop_order_id: 'wo-1',
      workshop_order: { status: 'IN_PROGRESS' },
    },
  };

  it('links the catalog article, makes the line pickable and reserves stock', async () => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(requestedLine);
    tx.catalogItem.findFirst.mockResolvedValue({
      id: 'c-1',
      sku: 'WB-1034-BOS',
      name: 'Wischerblatt',
      retail_price: new Prisma.Decimal('12.50'),
    });
    tx.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 1 });
    tx.workshopTaskLineItem.findFirstOrThrow.mockResolvedValue({
      id: 'li-1',
      type: 'PART',
      catalog_item_id: 'c-1',
      quantity: new Prisma.Decimal(1),
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
    });
    tx.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        location_id: 'bin-a',
        quantity_on_hand: new Prisma.Decimal(5),
        quantity_reserved: new Prisma.Decimal(0),
      },
    ]);

    const result = await service.assign('li-1', { catalogItemId: 'c-1' });

    expect(
      tx.workshopTaskLineItem.findFirst.mock.calls[0][0].where.tenant_id,
    ).toBe('tenant-1');
    expect(tx.catalogItem.findFirst.mock.calls[0][0].where).toEqual({
      id: 'c-1',
      tenant_id: 'tenant-1',
    });
    expect(
      tx.workshopTaskLineItem.updateMany.mock.calls[0][0].data,
    ).toMatchObject({
      catalog_item_id: 'c-1',
      description: 'Wischerblatt',
      requested_text: 'Kennzeichenhalter vorne',
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
    });
    expect(atp.reserveOnHand).toHaveBeenCalledTimes(1);
    expect(result.partExecutionStatus).toBe(
      WorkshopPartLineExecutionStatus.PENDING_PICK,
    );
  });

  it('gives an exchange part linked through a request its core charge (AUT-644)', async () => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(requestedLine);
    tx.catalogItem.findFirst.mockResolvedValue({
      id: 'c-1',
      sku: 'ALT-1',
      name: 'Lichtmaschine',
    });
    tx.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 1 });
    tx.workshopTaskLineItem.findFirstOrThrow.mockResolvedValue({
      id: 'li-1',
      type: 'PART',
      catalog_item_id: 'c-1',
      quantity: new Prisma.Decimal(1),
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
    });
    const create = jest.fn(async () => ({}));
    Object.assign(tx.workshopTaskLineItem, {
      create,
      findMany: jest.fn(async () => [
        {
          id: 'li-1',
          workshop_task_id: 'task-1',
          item_no: 'ALT-1',
          quantity: new Prisma.Decimal(1),
          tax_rate: null,
          tax_reason: null,
          cost_bearer: null,
          catalog_item: {
            is_exchange_part: true,
            core_charge_net: new Prisma.Decimal(50),
          },
          workshop_task: { workshop_order: { site_id: 'site-1' } },
        },
      ]),
    });
    Object.assign(tx, { site: { findFirst: jest.fn(async () => null) } });

    await service.assign('li-1', { catalogItemId: 'c-1' });

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        line_kind: 'CORE_CHARGE',
        linked_line_id: 'li-1',
      }),
    });
  });

  it.each([
    [
      'a line that is not open',
      {
        ...requestedLine,
        part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      },
      { id: 'c-1', sku: 'S', name: 'N', retail_price: null },
      UnprocessableEntityException,
    ],
    ['a foreign catalog article', requestedLine, null, NotFoundException],
  ])('rejects %s', async (_name, line, catalogItem, errorType) => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(line);
    tx.catalogItem.findFirst.mockResolvedValue(catalogItem);
    await expect(
      service.assign('li-1', { catalogItemId: 'c-1' }),
    ).rejects.toBeInstanceOf(errorType);
    expect(tx.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
  });

  it('rejects when a concurrent assign claimed the line first', async () => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(requestedLine);
    tx.catalogItem.findFirst.mockResolvedValue({
      id: 'c-1',
      sku: 'S',
      name: 'N',
      retail_price: null,
    });
    tx.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.assign('li-1', { catalogItemId: 'c-1' }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(atp.reserveOnHand).not.toHaveBeenCalled();
  });

  it('returns 404 for a line of another tenant or site', async () => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(null);
    await expect(
      service.assign('li-x', { catalogItemId: 'c-1' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('AUT-4393 refuses to change the part of a line on an issued invoice', async () => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue({ id: 'li-1' });
    tx.invoiceItem.findFirst.mockReturnValueOnce({ id: 'item-1' });

    await expect(
      service.assign('li-1', { catalogItemId: 'c-1' }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED' },
    });
    expect(tx.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
  });
});
