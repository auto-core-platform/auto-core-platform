import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NotFoundException,
  UnprocessableEntityException,
  ConflictException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service.js';
import { PushNotifierService } from '../push/push-notifier.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { WorkshopPickPartsService } from './workshop-pick-parts.service.js';
import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  mockLedgerService,
  mockPrisma,
  mockSiteContext,
  resetWorkshopMocks,
  workshopLedgerProvider,
  workshopPrismaProvider,
  workshopSiteProvider,
  workshopTenantProvider,
  TransactionType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from './workshop.spec.support.js';

describe('WorkshopPickPartsService', () => {
  let service: WorkshopPickPartsService;
  const mockAtpService = {
    releaseOnHand: vi.fn().mockResolvedValue(undefined),
    reserveOnHand: vi.fn().mockResolvedValue(undefined),
  };

  const mockPushNotifier = {
    enqueueInTx: vi.fn(),
    wakeUp: vi.fn(),
  };

  beforeEach(async () => {
    mockPushNotifier.enqueueInTx.mockReset().mockResolvedValue(['push-1']);
    mockPushNotifier.wakeUp.mockReset().mockResolvedValue(undefined);
    mockAtpService.releaseOnHand.mockReset().mockResolvedValue(undefined);
    mockAtpService.reserveOnHand.mockReset().mockResolvedValue(undefined);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkshopPickPartsService,
        workshopPrismaProvider,
        workshopLedgerProvider,
        workshopTenantProvider,
        workshopSiteProvider,
        { provide: AtpService, useValue: mockAtpService },
        { provide: PushNotifierService, useValue: mockPushNotifier },
        {
          provide: AuditService,
          useValue: { recordTenantMutation: vi.fn() },
        },
      ],
    }).compile();

    service = module.get(WorkshopPickPartsService);
    resetWorkshopMocks();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockPrisma.$executeRaw.mockResolvedValue(1);
    mockPrisma.catalogItem.findMany.mockResolvedValue([
      { id: 'item-1', sku: 'SKU-1' },
    ]);
    mockPrisma.inventoryStock.findMany.mockResolvedValue([]);
    mockPrisma.inventoryTransaction.findMany.mockResolvedValue([]);
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTask.findMany.mockResolvedValue([]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([]);
  });
  it('refuses a tote that another open order holds and names that order', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-3',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      staging_location_id: null,
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      { order_number: 'WO-2026-0004' },
    ]);

    await expect(
      service.pickParts('wo-3', {
        destinationLocationId: 'tote-1',
        items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }],
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'STAGING_TOTE_OCCUPIED',
        orderNumber: 'WO-2026-0004',
      },
    });
    expect(mockPrisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: expect.any(String),
          site_id: 'site-1',
          staging_location_id: 'tote-1',
          id: { not: 'wo-3' },
        }),
      }),
    );
  });

  describe('a deactivated tote with the lowest code (AUT-4436)', () => {
    const totes = [
      { id: 'tote-off', code: 'T1', name: 'Off', is_active: false },
      { id: 'tote-on', code: 'T2', name: 'On', is_active: true },
    ];
    type Rule = { is_active?: boolean; id?: string };
    type Where = Rule & { OR?: Rule[] };

    beforeEach(() => {
      // Answers like the database for the activity filter of the tote query.
      mockPrisma.storageLocation.findMany.mockImplementation(
        ({ where }: { where: Where }) =>
          Promise.resolve(
            totes.filter((tote) =>
              (where.OR ?? [where]).some(
                (rule) =>
                  rule.id === tote.id || rule.is_active === tote.is_active,
              ),
            ),
          ),
      );
    });

    it('is neither listed nor suggested for the picking window or the scanner', async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        id: 'wo-3',
        staging_location_id: null,
      });

      const result = await service.getStagingTotes('wo-3');

      expect(result.totes.map((tote) => tote.id)).toEqual(['tote-on']);
      expect(result.suggestedLocationId).toBe('tote-on');
      await expect(service.findFreeToteId()).resolves.toBe('tote-on');
    });

    it("stays listed while it is the order's own tote", async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        id: 'wo-3',
        staging_location_id: 'tote-off',
      });

      const result = await service.getStagingTotes('wo-3');

      expect(result.suggestedLocationId).toBe('tote-off');
    });
  });

  it('suggests the free tote with the lowest code and marks occupied ones', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-3',
      staging_location_id: null,
    });
    mockPrisma.storageLocation.findMany.mockResolvedValue([
      { id: 'tote-1', code: 'ZZ-TOTE-W1', name: 'Tote 1' },
      { id: 'tote-2', code: 'ZZ-TOTE-W2', name: 'Tote 2' },
    ]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      { staging_location_id: 'tote-1', order_number: 'WO-2026-0004' },
    ]);

    await expect(service.getStagingTotes('wo-3')).resolves.toEqual({
      totes: [
        {
          id: 'tote-1',
          code: 'ZZ-TOTE-W1',
          name: 'Tote 1',
          occupiedByOrderNumber: 'WO-2026-0004',
        },
        {
          id: 'tote-2',
          code: 'ZZ-TOTE-W2',
          name: 'Tote 2',
          occupiedByOrderNumber: null,
        },
      ],
      suggestedLocationId: 'tote-2',
    });
  });

  it('keeps the own tote as suggestion', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-3',
      staging_location_id: 'tote-1',
    });
    mockPrisma.storageLocation.findMany.mockResolvedValue([
      { id: 'tote-1', code: 'T1', name: 'Tote 1' },
    ]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([]);
    await expect(service.getStagingTotes('wo-3')).resolves.toMatchObject({
      suggestedLocationId: 'tote-1',
    });
  });

  it('reports no free tote as null', async () => {
    mockPrisma.storageLocation.findMany.mockResolvedValue([
      { id: 'tote-1', code: 'T1', name: 'Tote 1' },
    ]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      { staging_location_id: 'tote-1', order_number: 'WO-9' },
    ]);
    await expect(service.findFreeToteId()).resolves.toBeNull();
  });

  it('keeps an already shared own tote selectable and suggested', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-3',
      staging_location_id: 'tote-1',
    });
    mockPrisma.storageLocation.findMany.mockResolvedValue([
      { id: 'tote-1', code: 'T1', name: 'Tote 1' },
      { id: 'tote-2', code: 'T2', name: 'Tote 2' },
    ]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      { staging_location_id: 'tote-1', order_number: 'WO-2026-0004' },
    ]);
    const result = await service.getStagingTotes('wo-3');
    expect(result.suggestedLocationId).toBe('tote-1');
    expect(result.totes[0].occupiedByOrderNumber).toBeNull();
  });

  it('lets an order that already holds a shared tote keep picking into it', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-3',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      staging_location_id: 'tote-1',
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      { order_number: 'WO-2026-0004' },
    ]);

    // Whatever fails later in the unmocked pick, it is not the occupancy refusal.
    await expect(
      service.pickParts('wo-3', {
        destinationLocationId: 'tote-1',
        items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }],
      }),
    ).rejects.not.toMatchObject({
      response: { code: 'STAGING_TOTE_OCCUPIED' },
    });
    expect(mockPrisma.workshopOrder.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('locks the destination tote row before it checks the occupancy', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-3',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      staging_location_id: null,
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      { order_number: 'WO-2026-0004' },
    ]);

    await expect(
      service.pickParts('wo-3', {
        destinationLocationId: 'tote-1',
        items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }],
      }),
    ).rejects.toMatchObject({ response: { code: 'STAGING_TOTE_OCCUPIED' } });
    expect(mockPrisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      mockPrisma.workshopOrder.findMany.mock.invocationCallOrder[0],
    );
  });

  it('404s staging totes of an unknown order', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue(null);
    await expect(service.getStagingTotes('nope')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('rejects pick-parts when workshop order status is not eligible', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.COMPLETED,
      order_number: 'WO-2026-0001',
    });

    await expect(
      service.pickParts('wo-1', {
        destinationLocationId: 'dest-1',
        items: [
          {
            workshopTaskLineItemId: 'line-1',
            quantity: 1,
          },
        ],
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'WORKSHOP_PICK_ORDER_NOT_ELIGIBLE',
      }),
    });
  });

  it('rejects a different staging tote with a coded conflict', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      staging_location_id: 'tote-other',
    });

    await expect(
      service.pickParts('wo-1', {
        destinationLocationId: 'tote-1',
        items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }],
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        code: 'WORKSHOP_PICK_TOTE_MISMATCH',
      }),
    });
  });

  it('refuses to pick for a declined estimate before any stock moves (AUT-3875)', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      staging_location_id: null,
    });
    mockPrisma.workshopEstimate.findMany.mockResolvedValue([
      {
        workshop_order_id: 'wo-1',
        workshop_order: {
          approval_limit_cents: null,
          payer_approval_date: null,
        },
        versions: [{ status: 'DECLINED' }],
      },
    ]);

    await expect(
      service.pickParts('wo-1', {
        destinationLocationId: 'tote-1',
        items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }],
      }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_PICK_ESTIMATE_DECLINED' },
    });
    expect(mockPrisma.partsReservation.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.storageLocation.findFirst).not.toHaveBeenCalled();
  });

  it('rejects cancelled workshop lines before reservation or ledger side effects', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      staging_location_id: null,
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    const cancelledLine = {
      id: 'line-1',
      workshop_task_id: 'task-1',
      catalog_item_id: 'item-1',
      quantity: new Prisma.Decimal(2),
      part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
    };
    mockPrisma.workshopTaskLineItem.findMany.mockImplementation(
      async ({ where }) => (where.OR ? [] : [cancelledLine]),
    );
    mockPrisma.partsReservation.findMany.mockResolvedValue([
      {
        id: 'reservation-1',
        workshop_task_line_item_id: 'line-1',
        quantity: new Prisma.Decimal(2),
        quantity_received: new Prisma.Decimal(0),
        quantity_staged: new Prisma.Decimal(0),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: 'bin-a',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    mockPrisma.storageLocation.findMany.mockResolvedValue([
      { id: 'bin-a', type: 'bin', deletedAt: null, site_id: 'site-1' },
    ]);
    mockPrisma.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'item-1',
        location_id: 'bin-a',
        quantity_on_hand: new Prisma.Decimal(2),
        quantity_reserved: new Prisma.Decimal(2),
      },
    ]);
    mockPrisma.partsReservation.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.pickParts('wo-1', {
        destinationLocationId: 'tote-1',
        items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }],
      }),
    ).rejects.toThrow(NotFoundException);

    expect(mockPrisma.workshopTaskLineItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { part_execution_status: null },
            {
              part_execution_status: {
                not: WorkshopPartLineExecutionStatus.CANCELLED,
              },
            },
          ],
        }),
      }),
    );
    expect(mockPrisma.partsReservation.findMany).not.toHaveBeenCalled();
    expect(mockLedgerService.recordTransactions).not.toHaveBeenCalled();
  });

  // AUT-988: a normal bin in the active site was reported as missing from the site instead of not being a tote.
  it('rejects a normal bin destination as not a staging tote', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      staging_location_id: null,
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'bin-1',
      type: 'bin',
      deletedAt: null,
      site_id: 'site-1',
    });

    const pick = service.pickParts('wo-1', {
      destinationLocationId: 'bin-1',
      items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }],
    });

    await expect(pick).rejects.toThrow(UnprocessableEntityException);
    await expect(pick).rejects.toThrow(
      'Destination location is not a staging tote.',
    );
    await expect(pick).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'WORKSHOP_PICK_DESTINATION_NOT_TOTE',
      }),
    });
    // The lookup must not filter on type, or a real bin would come back as missing (404).
    expect(mockPrisma.storageLocation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.not.objectContaining({ type: expect.anything() }),
      }),
    );
    expect(mockPrisma.workshopTaskLineItem.findMany).not.toHaveBeenCalled();
  });

  it('rejects a tote pick when the order belongs to another site', async () => {
    mockSiteContext.getSiteId.mockResolvedValueOnce('site-2');
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      order_number: 'WO-2026-0001',
    });

    await expect(
      service.pickParts('wo-1', {
        destinationLocationId: 'tote-1',
        items: [
          {
            workshopTaskLineItemId: 'line-1',
            quantity: 1,
          },
        ],
      }),
    ).rejects.toThrow(NotFoundException);

    expect(mockPrisma.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ site_id: 'site-2' }),
      }),
    );
    expect(mockPrisma.storageLocation.findFirst).not.toHaveBeenCalled();
  });

  it('pickPartsToTotals issues nothing when the line is already at its total', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      staging_location_id: 'tote-1',
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        workshop_task_id: 'task-1',
        catalog_item_id: 'item-1',
        quantity: new Prisma.Decimal(4),
        part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      },
    ]);
    mockPrisma.partsReservation.findMany.mockResolvedValue([
      {
        id: 'reservation-1',
        workshop_task_line_item_id: 'line-1',
        quantity: new Prisma.Decimal(4),
        quantity_received: new Prisma.Decimal(4),
        quantity_staged: new Prisma.Decimal(4),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.STAGED,
        location_id: 'bin-a',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);

    const result = await service.pickPartsToTotals(
      'wo-1',
      'tote-1',
      new Map([['line-1', new Prisma.Decimal(4)]]),
    );

    expect(result.movedLines).toEqual([]);
    expect(mockLedgerService.recordTransactions).not.toHaveBeenCalled();
  });

  it('allocates from multiple source bins and records paired ledger transfers', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      order_number: 'WO-2026-0001',
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        workshop_task_id: 'task-1',
        item_no: 'SKU-1',
        catalog_item_id: 'item-1',
        quantity: new Prisma.Decimal(4),
      },
    ]);
    mockPrisma.partsReservation.findMany.mockResolvedValue([
      {
        id: 'reservation-1',
        workshop_task_line_item_id: 'line-1',
        quantity: new Prisma.Decimal(4),
        quantity_received: new Prisma.Decimal(0),
        quantity_staged: new Prisma.Decimal(0),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: 'bin-a',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    mockPrisma.storageLocation.findMany.mockResolvedValue([
      { id: 'bin-a', type: 'bin', deletedAt: null, site_id: 'site-1' },
    ]);
    mockPrisma.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'item-1',
        location_id: 'bin-a',
        quantity_on_hand: new Prisma.Decimal(4),
        quantity_reserved: new Prisma.Decimal(4),
      },
    ]);
    mockPrisma.inventoryTransaction.findMany.mockResolvedValue([
      {
        item_id: 'item-1',
        location_id: 'bin-a',
        cost_basis: new Prisma.Decimal('12.50'),
      },
    ]);
    mockPrisma.partsReservation.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });

    await service.pickParts('wo-1', {
      destinationLocationId: 'tote-1',
      items: [
        {
          workshopTaskLineItemId: 'line-1',
          quantity: 4,
        },
      ],
    });

    expect(mockLedgerService.recordTransactions).toHaveBeenCalledTimes(1);
    expect(mockLedgerService.recordTransactions.mock.calls[0]?.[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          itemId: 'item-1',
          locationId: 'bin-a',
          quantity: new Prisma.Decimal(-4),
          type: TransactionType.TRANSFER_OUT,
          partsReservationId: 'reservation-1',
          costBasis: new Prisma.Decimal('12.50'),
        }),
        expect.objectContaining({
          itemId: 'item-1',
          locationId: 'tote-1',
          quantity: new Prisma.Decimal(4),
          type: TransactionType.TRANSFER_IN,
          partsReservationId: 'reservation-1',
          costBasis: new Prisma.Decimal('12.50'),
        }),
      ]),
    );
    expect(mockPrisma.partsReservation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'reservation-1' }),
        data: expect.objectContaining({
          quantity_received: { increment: new Prisma.Decimal(4) },
          quantity_staged: { increment: new Prisma.Decimal(4) },
          tote_cost_basis: new Prisma.Decimal('12.50'),
        }),
      }),
    );
    expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'wo-1',
          status: {
            in: [
              WorkshopOrderStatus.SCHEDULED,
              WorkshopOrderStatus.INTAKE,
              WorkshopOrderStatus.IN_PROGRESS,
            ],
          },
        }),
        data: {
          staging_location_id: 'tote-1',
        },
      }),
    );
  });

  it('does not overcommit the same source bin across same-SKU lines in one request', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      order_number: 'WO-2026-0001',
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        workshop_task_id: 'task-1',
        item_no: 'SKU-1',
        catalog_item_id: 'item-1',
        quantity: new Prisma.Decimal(1),
      },
      {
        id: 'line-2',
        workshop_task_id: 'task-1',
        item_no: 'SKU-1',
        catalog_item_id: 'item-1',
        quantity: new Prisma.Decimal(1),
      },
    ]);
    mockPrisma.partsReservation.findMany.mockResolvedValue([
      {
        id: 'reservation-1',
        workshop_task_line_item_id: 'line-1',
        quantity: new Prisma.Decimal(1),
        quantity_received: new Prisma.Decimal(0),
        quantity_staged: new Prisma.Decimal(0),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: 'bin-a',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
      {
        id: 'reservation-2',
        workshop_task_line_item_id: 'line-2',
        quantity: new Prisma.Decimal(1),
        quantity_received: new Prisma.Decimal(0),
        quantity_staged: new Prisma.Decimal(0),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: 'bin-b',
        createdAt: new Date('2026-01-01T00:00:01Z'),
      },
    ]);
    mockPrisma.storageLocation.findMany.mockResolvedValue([
      { id: 'bin-a', type: 'bin', deletedAt: null, site_id: 'site-1' },
      { id: 'bin-b', type: 'bin', deletedAt: null, site_id: 'site-1' },
    ]);
    mockPrisma.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'item-1',
        location_id: 'bin-a',
        quantity_on_hand: new Prisma.Decimal(1),
        quantity_reserved: new Prisma.Decimal(1),
      },
      {
        id: 'stock-2',
        catalog_item_id: 'item-1',
        location_id: 'bin-b',
        quantity_on_hand: new Prisma.Decimal(1),
        quantity_reserved: new Prisma.Decimal(1),
      },
    ]);
    mockPrisma.inventoryTransaction.findMany.mockResolvedValue([
      { item_id: 'item-1', location_id: 'bin-a', cost_basis: null },
    ]);
    mockPrisma.partsReservation.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });

    await service.pickParts('wo-1', {
      destinationLocationId: 'tote-1',
      items: [
        {
          workshopTaskLineItemId: 'line-1',
          quantity: 1,
          sourceLocationId: 'bin-a',
        },
        {
          workshopTaskLineItemId: 'line-2',
          quantity: 1,
          sourceLocationId: 'bin-b',
        },
      ],
    });

    expect(mockLedgerService.recordTransactions).toHaveBeenCalledTimes(1);
    const recordedTransactions =
      mockLedgerService.recordTransactions.mock.calls[0]?.[0] ?? [];
    const transferOutTransactions = recordedTransactions.filter(
      (transaction: any) => transaction.type === TransactionType.TRANSFER_OUT,
    );

    expect(transferOutTransactions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          locationId: 'bin-a',
          quantity: new Prisma.Decimal(-1),
        }),
        expect.objectContaining({
          locationId: 'bin-b',
          quantity: new Prisma.Decimal(-1),
        }),
      ]),
    );
  });

  function arrangeShortagePick(params: {
    lineQuantity: number;
    reservations?: Array<Record<string, unknown>>;
    freeStock: number;
  }) {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      staging_location_id: null,
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        workshop_task_id: 'task-1',
        catalog_item_id: 'item-1',
        quantity: new Prisma.Decimal(params.lineQuantity),
      },
    ]);
    mockPrisma.partsReservation.findMany.mockResolvedValue(
      params.reservations ?? [],
    );
    mockPrisma.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'item-1',
        location_id: 'bin-a',
        quantity_on_hand: new Prisma.Decimal(params.freeStock),
        quantity_reserved: new Prisma.Decimal(0),
      },
    ]);
  }

  function reservationRow(overrides: Record<string, unknown>) {
    return {
      id: 'reservation-1',
      workshop_task_line_item_id: 'line-1',
      quantity: new Prisma.Decimal(1),
      quantity_received: new Prisma.Decimal(0),
      quantity_staged: new Prisma.Decimal(0),
      quantity_consumed: new Prisma.Decimal(0),
      quantity_returned: new Prisma.Decimal(0),
      kind: PartsReservationKind.ON_HAND,
      status: PartsReservationStatus.OPEN,
      location_id: 'bin-a',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      ...overrides,
    };
  }

  async function pickLine1(quantity: number) {
    return service.pickParts('wo-1', {
      destinationLocationId: 'tote-1',
      items: [{ workshopTaskLineItemId: 'line-1', quantity }],
    });
  }

  it.each([
    ['no stock and no reservation', 1, [], 0, 1, 0],
    ['partial stock', 5, [], 2, 3, 2],
    [
      'an existing partial reservation',
      2,
      [reservationRow({ quantity: new Prisma.Decimal(1) })],
      0,
      1,
      0,
    ],
  ])(
    'names the shortage and changes nothing with %s',
    async (
      _name,
      pickQuantity,
      reservations,
      freeStock,
      missing,
      available,
    ) => {
      arrangeShortagePick({
        lineQuantity: pickQuantity,
        reservations,
        freeStock,
      });

      await expect(pickLine1(pickQuantity)).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'PICK_STOCK_SHORTAGE',
          message: `Shortage for line line-1: ${missing} more needed than available in stock (${available} available).`,
          lineId: 'line-1',
          requested: String(pickQuantity),
          missing: String(missing),
          available: String(available),
          pickable: String(pickQuantity - missing),
        }),
      });

      expect(mockAtpService.reserveOnHand).not.toHaveBeenCalled();
      expect(mockPrisma.partsReservation.create).not.toHaveBeenCalled();
      expect(mockPrisma.partsReservation.updateMany).not.toHaveBeenCalled();
      expect(mockLedgerService.recordTransactions).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      'an open requisition reservation already covers the line',
      [
        reservationRow({
          kind: PartsReservationKind.REQUISITION,
          quantity: new Prisma.Decimal(2),
        }),
      ],
    ],
    [
      'the line quantity is already consumed',
      [
        reservationRow({
          quantity: new Prisma.Decimal(2),
          quantity_received: new Prisma.Decimal(2),
          quantity_consumed: new Prisma.Decimal(2),
          status: PartsReservationStatus.FULFILLED,
        }),
      ],
    ],
  ])('does not reserve past the line quantity when %s', async (_name, all) => {
    arrangeShortagePick({ lineQuantity: 2, reservations: [], freeStock: 10 });
    // loadAndLockPickContext sees only ON_HAND OPEN/STAGED rows; the cap reads every reservation of the line.
    mockPrisma.partsReservation.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(all);

    await expect(pickLine1(2)).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'WORKSHOP_PICK_QUANTITY_EXCEEDS_LINE',
        requested: '2',
      }),
    });

    expect(mockAtpService.reserveOnHand).not.toHaveBeenCalled();
    expect(mockPrisma.partsReservation.create).not.toHaveBeenCalled();
  });

  it.each([
    ['no stock', 2, [], 0, '2', '2', '0', '0', false, null],
    ['partial stock', 5, [], 2, '5', '3', '0', '2', true, ['2', '2']],
    ['enough free stock', 2, [], 9, '2', '0', '0', '9', true, ['2', '9']],
    [
      'an open reservation covers the rest',
      3,
      [reservationRow({ quantity: new Prisma.Decimal(2) })],
      1,
      '3',
      '0',
      '2',
      '1',
      true,
      ['3', '3'],
    ],
  ])(
    'reports the Fehlmenge of a pending line without reserving: %s',
    async (
      _name,
      lineQuantity,
      reservations,
      freeStock,
      remaining,
      shortage,
      reserved,
      available,
      hasLocation,
      bin,
    ) => {
      arrangeShortagePick({ lineQuantity, reservations, freeStock });
      mockPrisma.storageLocation.findMany.mockResolvedValue([
        {
          id: 'bin-a',
          code: 'A-01',
          name: 'Fach 01',
          parent: { name: 'Regal A' },
        },
      ]);
      mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
        {
          id: 'line-1',
          catalog_item_id: 'item-1',
          quantity: new Prisma.Decimal(lineQuantity),
          parts_reservations: reservations,
        },
      ]);

      const result = await service.getPickAvailability('wo-1');

      expect(result.lines).toEqual([
        {
          workshopTaskLineItemId: 'line-1',
          remaining,
          shortage,
          reserved,
          available,
          ordered: '0',
          releasable: '0',
          requested: '0',
          purchaseOrder: null,
          location: hasLocation
            ? {
                id: 'bin-a',
                code: 'A-01',
                name: 'Fach 01',
                parentName: 'Regal A',
              }
            : null,
          bins: bin
            ? [
                {
                  id: 'bin-a',
                  code: 'A-01',
                  name: 'Fach 01',
                  parentName: 'Regal A',
                  planned: bin[0],
                  available: bin[1],
                },
              ]
            : [],
        },
      ]);
      if (hasLocation) {
        const locationQuery =
          mockPrisma.storageLocation.findMany.mock.calls[0][0];
        expect(locationQuery.where).toMatchObject({
          id: { in: ['bin-a'] },
          tenant_id: '00000000-0000-0000-0000-000000000001',
          site_id: 'site-1',
        });
      } else {
        expect(mockPrisma.storageLocation.findMany).not.toHaveBeenCalled();
      }
      const stockQuery = mockPrisma.inventoryStock.findMany.mock.calls[0][0];
      expect(stockQuery.where).toMatchObject({
        tenant_id: '00000000-0000-0000-0000-000000000001',
        site_id: 'site-1',
      });
      expect(mockAtpService.reserveOnHand).not.toHaveBeenCalled();
      expect(mockPrisma.partsReservation.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['ordered covers the line, no free stock', 4, 0, '4', '0'],
    ['ordered covers the line, free stock exists', 4, 20, '4', '0'],
    ['ordered covers part of the line', 4, 1, '2', '1'],
  ])(
    'keeps ordered quantity out of the pickable part (AUT-2762): %s',
    async (_name, lineQuantity, freeStock, orderedQty, shortage) => {
      arrangeShortagePick({ lineQuantity, reservations: [], freeStock });
      mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
        {
          id: 'line-1',
          catalog_item_id: 'item-1',
          quantity: new Prisma.Decimal(lineQuantity),
          parts_reservations: [
            reservationRow({
              kind: PartsReservationKind.REQUISITION,
              status: PartsReservationStatus.ORDERED,
              quantity: new Prisma.Decimal(orderedQty),
              location_id: null,
              purchase_order_item: {
                purchase_order: { id: 'po-1', order_number: 'PO-2026-0007' },
              },
            }),
          ],
        },
      ]);

      const result = await service.getPickAvailability('wo-1');

      expect(result.lines[0]).toMatchObject({
        remaining: String(lineQuantity),
        shortage,
        reserved: '0',
        ordered: orderedQty,
        releasable: orderedQty,
        purchaseOrder: { id: 'po-1', number: 'PO-2026-0007' },
      });
    },
  );

  it('counts returned parts as missing again in the Fehlmenge (AUT-3125)', async () => {
    arrangeShortagePick({ lineQuantity: 4, reservations: [], freeStock: 2 });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        catalog_item_id: 'item-1',
        quantity: new Prisma.Decimal(4),
        parts_reservations: [
          reservationRow({
            status: PartsReservationStatus.STAGED,
            quantity: new Prisma.Decimal(2),
            quantity_received: new Prisma.Decimal(2),
            quantity_staged: new Prisma.Decimal(1),
            quantity_returned: new Prisma.Decimal(1),
          }),
        ],
      },
    ]);

    const result = await service.getPickAvailability('wo-1');

    expect(result.lines[0]).toMatchObject({ remaining: '3', shortage: '1' });
  });

  it.each([
    ['DRAFT', '1', null],
    ['SENT', '0', 'po-1'],
  ])(
    'counts a slice on a %s purchase order as requested %s (AUT-4112)',
    async (status, requested, purchaseOrderId) => {
      arrangeShortagePick({ lineQuantity: 1, reservations: [], freeStock: 0 });
      mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
        {
          id: 'line-1',
          catalog_item_id: 'item-1',
          quantity: new Prisma.Decimal(1),
          parts_reservations: [
            reservationRow({
              kind: PartsReservationKind.REQUISITION,
              status: PartsReservationStatus.OPEN,
              quantity: new Prisma.Decimal(1),
              location_id: null,
              purchase_order_item: {
                purchase_order: {
                  id: 'po-1',
                  order_number: 'PO-2026-0007',
                  status,
                },
              },
            }),
          ],
        },
      ]);

      const result = await service.getPickAvailability('wo-1');

      expect(result.lines[0]).toMatchObject({ ordered: '1', requested });
      expect(result.lines[0].purchaseOrder?.id ?? null).toBe(purchaseOrderId);
    },
  );

  it('does not offer to release a partly received, staged slice (AUT-2762)', async () => {
    arrangeShortagePick({ lineQuantity: 4, reservations: [], freeStock: 20 });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        catalog_item_id: 'item-1',
        quantity: new Prisma.Decimal(4),
        parts_reservations: [
          reservationRow({
            kind: PartsReservationKind.REQUISITION,
            status: PartsReservationStatus.ORDERED,
            quantity: new Prisma.Decimal(4),
            quantity_received: new Prisma.Decimal(2),
            quantity_staged: new Prisma.Decimal(2),
            location_id: null,
            purchase_order_item: null,
          }),
        ],
      },
    ]);

    const result = await service.getPickAvailability('wo-1');

    // AUT-4112: the two received pieces are no longer on order.
    expect(result.lines[0]).toMatchObject({
      remaining: '2',
      ordered: '2',
      releasable: '0',
    });
  });

  it.each([
    ['in the tote', PartsReservationStatus.STAGED, 1, 0],
    ['issued', PartsReservationStatus.FULFILLED, 0, 1],
  ])(
    'counts the delivered part of a cancelled order (%s) as delivered, not as ordered (AUT-3283)',
    async (_name, status, staged, consumed) => {
      arrangeShortagePick({ lineQuantity: 4, reservations: [], freeStock: 0 });
      mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
        {
          id: 'line-1',
          catalog_item_id: 'item-1',
          quantity: new Prisma.Decimal(4),
          parts_reservations: [
            reservationRow({
              kind: PartsReservationKind.REQUISITION,
              status,
              quantity: new Prisma.Decimal(1),
              quantity_received: new Prisma.Decimal(1),
              quantity_staged: new Prisma.Decimal(staged),
              quantity_consumed: new Prisma.Decimal(consumed),
              location_id: null,
              purchase_order_item: {
                purchase_order: { id: 'po-1', order_number: 'PO-2026-0021' },
              },
            }),
          ],
        },
      ]);

      const result = await service.getPickAvailability('wo-1');

      expect(result.lines[0]).toMatchObject({
        remaining: '3',
        shortage: '3',
        ordered: '0',
        purchaseOrder: null,
      });
    },
  );

  const queueLine = (orderId: string, id: string, quantity: number) => ({
    id,
    catalog_item_id: 'item-1',
    quantity: new Prisma.Decimal(quantity),
    parts_reservations: [],
    workshop_task: { workshop_order_id: orderId },
  });

  const arrangeQueueStock = (free: number) =>
    mockPrisma.inventoryStock.findMany.mockResolvedValue([
      {
        catalog_item_id: 'item-1',
        quantity_on_hand: new Prisma.Decimal(free),
        quantity_reserved: new Prisma.Decimal(0),
      },
    ]);

  it.each([
    ['uncovered quantity', 0, ['wo-1', 'wo-2']],
    ['free stock covers each order on its own', 2, []],
    ['free stock covers only the smaller order', 1, ['wo-2']],
  ])(
    'lists the orders in Fehlmenge for a queue page: %s',
    async (_name, freeStock, expected) => {
      mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
        queueLine('wo-1', 'line-1', 1),
        queueLine('wo-2', 'line-2', 2),
      ]);
      arrangeQueueStock(freeStock);

      const result = await service.getPickShortageOrderIds([
        'wo-1',
        'wo-2',
        'wo-1',
      ]);

      expect(result).toEqual({ shortageOrderIds: expected });
    },
  );

  it('reads a whole queue page once, tenant and site scoped, done tasks included (AUT-4116)', async () => {
    const orderIds = Array.from({ length: 100 }, (_, index) => `wo-${index}`);
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue(
      orderIds.map((id) => queueLine(id, `line-${id}`, 1)),
    );
    arrangeQueueStock(0);

    const result = await service.getPickShortageOrderIds(orderIds);

    expect(result.shortageOrderIds).toEqual(orderIds);
    expect(mockPrisma.workshopTaskLineItem.findMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.inventoryStock.findMany).toHaveBeenCalledTimes(1);
    const [{ where }] = mockPrisma.workshopTaskLineItem.findMany.mock.calls[0];
    const tenant_id = where.tenant_id;
    expect(tenant_id).toBe('00000000-0000-0000-0000-000000000001');
    expect(where.workshop_task).toEqual({
      tenant_id,
      workshop_order_id: { in: orderIds },
      workshop_order: { site_id: 'site-1' },
    });
  });

  it('answers 404 for an order outside the active site', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue(null);

    await expect(service.getPickAvailability('wo-x')).rejects.toThrow(
      'Workshop order wo-x not found',
    );
  });

  it('rejects source reservations outside the active site before ledger writes', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      staging_location_id: null,
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        workshop_task_id: 'task-1',
        item_no: 'SKU-1',
        catalog_item_id: 'item-1',
        quantity: new Prisma.Decimal(1),
      },
    ]);
    mockPrisma.partsReservation.findMany.mockResolvedValue([
      {
        id: 'reservation-1',
        workshop_task_line_item_id: 'line-1',
        quantity: new Prisma.Decimal(1),
        quantity_received: new Prisma.Decimal(0),
        quantity_staged: new Prisma.Decimal(0),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: 'foreign-bin',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    mockPrisma.storageLocation.findMany.mockResolvedValue([]);

    await expect(
      service.pickParts('wo-1', {
        destinationLocationId: 'tote-1',
        items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }],
      }),
    ).rejects.toThrow(/source location/i);

    expect(mockLedgerService.recordTransactions).not.toHaveBeenCalled();
  });

  it('reserves free stock at the default bin first when no reservation exists, then picks it', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      staging_location_id: null,
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        workshop_task_id: 'task-1',
        catalog_item_id: 'item-1',
        quantity: new Prisma.Decimal(2),
      },
    ]);
    mockPrisma.partsReservation.findMany.mockResolvedValue([]);
    mockPrisma.catalogItemDefaultLocation.findMany.mockResolvedValue([
      { location_id: 'bin-default' },
    ]);
    const bigBin = {
      id: 'stock-big',
      catalog_item_id: 'item-1',
      location_id: 'bin-big',
      quantity_on_hand: new Prisma.Decimal(10),
      quantity_reserved: new Prisma.Decimal(0),
    };
    const defaultBin = {
      id: 'stock-default',
      catalog_item_id: 'item-1',
      location_id: 'bin-default',
      quantity_on_hand: new Prisma.Decimal(3),
      quantity_reserved: new Prisma.Decimal(0),
    };
    mockPrisma.inventoryStock.findMany
      .mockResolvedValueOnce([bigBin, defaultBin])
      .mockResolvedValueOnce([bigBin, defaultBin])
      .mockResolvedValue([
        { ...defaultBin, quantity_reserved: new Prisma.Decimal(2) },
      ]);
    mockPrisma.storageLocation.findMany.mockResolvedValue([
      { id: 'bin-default', type: 'bin', deletedAt: null, site_id: 'site-1' },
    ]);
    mockPrisma.partsReservation.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'reservation-new',
        quantity_received: new Prisma.Decimal(0),
        quantity_staged: new Prisma.Decimal(0),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        tote_cost_basis: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        ...data,
      }),
    );
    mockPrisma.partsReservation.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });

    mockPrisma.workshopTask.findMany.mockResolvedValue([
      {
        id: 'task-1',
        mechanic_id: 'mech-1',
        line_items_version: 1,
        workshop_order: {
          id: 'wo-1',
          mechanic_id: null,
          stagingLocation: { code: 'ZZ-TOTE-W1' },
        },
        line_items: [{ part_execution_status: 'STAGED' }],
      },
    ]);

    await service.pickParts('wo-1', {
      destinationLocationId: 'tote-1',
      items: [{ workshopTaskLineItemId: 'line-1', quantity: 2 }],
    });

    expect(mockAtpService.reserveOnHand).toHaveBeenCalledTimes(1);
    expect(mockAtpService.reserveOnHand).toHaveBeenCalledWith(
      {
        stockId: 'stock-default',
        quantity: new Prisma.Decimal(2),
        siteId: 'site-1',
      },
      mockPrisma,
    );
    expect(mockPrisma.partsReservation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: expect.any(String),
        workshop_task_line_item_id: 'line-1',
        location_id: 'bin-default',
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
      }),
    });
    expect(mockPrisma.inventoryStock.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: expect.any(String),
          site_id: 'site-1',
        }),
      }),
    );
    expect(mockLedgerService.recordTransactions).toHaveBeenCalledTimes(1);
    expect(
      mockPrisma.workshopOrder.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(
      mockPrisma.workshopTask.findMany.mock.invocationCallOrder[0],
    );
    expect(mockPrisma.notificationOutbox.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          event_type: 'WORKSHOP_PARTS_READY',
          channel: 'IN_APP',
          payload: expect.objectContaining({ stagingToteCode: 'ZZ-TOTE-W1' }),
        }),
      ],
      skipDuplicates: true,
    });
    expect(mockPushNotifier.enqueueInTx).toHaveBeenCalledWith(
      mockPrisma,
      expect.objectContaining({
        eventType: 'WORKSHOP_PARTS_READY',
        extraEmployeeIds: ['mech-1'],
        workshopOrderId: 'wo-1',
      }),
      expect.any(Date),
    );
    expect(mockPushNotifier.wakeUp).toHaveBeenCalledWith(expect.any(String), [
      'push-1',
    ]);
    expect(mockPrisma.workshopTask.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: expect.any(String),
          id: { in: ['task-1'] },
        }),
      }),
    );
  });

  it('orders inbound cost by createdAt and seq and freezes a null first snapshot', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      staging_location_id: null,
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        workshop_task_id: 'task-1',
        item_no: 'SKU-1',
        catalog_item_id: 'item-1',
        quantity: new Prisma.Decimal(1),
      },
    ]);
    mockPrisma.partsReservation.findMany.mockResolvedValue([
      {
        id: 'reservation-1',
        workshop_task_line_item_id: 'line-1',
        quantity: new Prisma.Decimal(1),
        quantity_received: new Prisma.Decimal(0),
        quantity_staged: new Prisma.Decimal(0),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: 'bin-a',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    mockPrisma.storageLocation.findMany.mockResolvedValue([
      { id: 'bin-a', type: 'bin', deletedAt: null, site_id: 'site-1' },
    ]);
    mockPrisma.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'item-1',
        location_id: 'bin-a',
        quantity_on_hand: new Prisma.Decimal(1),
        quantity_reserved: new Prisma.Decimal(1),
      },
    ]);
    mockPrisma.inventoryTransaction.findMany.mockResolvedValue([
      {
        item_id: 'item-1',
        location_id: 'bin-a',
        cost_basis: null,
        createdAt: new Date('2026-01-02T00:00:00Z'),
        seq: 2,
      },
      {
        item_id: 'item-1',
        location_id: 'bin-a',
        cost_basis: new Prisma.Decimal('7.50'),
        createdAt: new Date('2026-01-02T00:00:00Z'),
        seq: 1,
      },
      {
        item_id: 'item-1',
        location_id: 'bin-a',
        cost_basis: new Prisma.Decimal('99.00'),
        createdAt: new Date('2026-01-01T00:00:00Z'),
        seq: 99,
      },
    ]);
    mockPrisma.partsReservation.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });

    await service.pickParts('wo-1', {
      destinationLocationId: 'tote-1',
      items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }],
    });

    expect(mockPrisma.inventoryTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
      }),
    );
    expect(mockPrisma.partsReservation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ tote_cost_basis: null }),
      }),
    );
  });

  it('preserves the first tote cost basis when staging a later received slice', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      staging_location_id: null,
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        workshop_task_id: 'task-1',
        item_no: 'SKU-1',
        catalog_item_id: 'item-1',
        quantity: new Prisma.Decimal(2),
      },
    ]);
    mockPrisma.partsReservation.findMany.mockResolvedValue([
      {
        id: 'reservation-1',
        workshop_task_line_item_id: 'line-1',
        quantity: new Prisma.Decimal(2),
        quantity_received: new Prisma.Decimal(1),
        quantity_staged: new Prisma.Decimal(1),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: 'bin-a',
        tote_cost_basis: new Prisma.Decimal('12.50'),
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    mockPrisma.storageLocation.findMany.mockResolvedValue([
      { id: 'bin-a', type: 'bin', deletedAt: null, site_id: 'site-1' },
    ]);
    mockPrisma.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'item-1',
        location_id: 'bin-a',
        quantity_on_hand: new Prisma.Decimal(1),
        quantity_reserved: new Prisma.Decimal(1),
      },
    ]);
    mockPrisma.partsReservation.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });

    await service.pickParts('wo-1', {
      destinationLocationId: 'tote-1',
      items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }],
    });

    expect(mockPrisma.inventoryTransaction.findMany).not.toHaveBeenCalled();
    expect(mockLedgerService.recordTransactions.mock.calls[0]?.[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          partsReservationId: 'reservation-1',
          costBasis: new Prisma.Decimal('12.50'),
        }),
      ]),
    );
    expect(mockPrisma.partsReservation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({
          tote_cost_basis: expect.anything(),
        }),
      }),
    );
  });

  it('delegates reserved release to AtpService instead of a local stock update', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      order_number: 'WO-2026-0001',
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        workshop_task_id: 'task-1',
        item_no: 'SKU-1',
        catalog_item_id: 'item-1',
        quantity: new Prisma.Decimal(2),
      },
    ]);
    mockPrisma.partsReservation.findMany.mockResolvedValue([
      {
        id: 'reservation-1',
        workshop_task_line_item_id: 'line-1',
        quantity: new Prisma.Decimal(2),
        quantity_received: new Prisma.Decimal(0),
        quantity_staged: new Prisma.Decimal(0),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: 'bin-a',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    mockPrisma.storageLocation.findMany.mockResolvedValue([
      { id: 'bin-a', type: 'bin', deletedAt: null, site_id: 'site-1' },
    ]);
    mockPrisma.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'item-1',
        location_id: 'bin-a',
        quantity_on_hand: new Prisma.Decimal(2),
        quantity_reserved: new Prisma.Decimal(2),
      },
    ]);
    mockPrisma.inventoryTransaction.findMany.mockResolvedValue([]);
    mockPrisma.partsReservation.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });

    await service.pickParts('wo-1', {
      destinationLocationId: 'tote-1',
      items: [{ workshopTaskLineItemId: 'line-1', quantity: 2 }],
    });

    expect(mockAtpService.releaseOnHand).toHaveBeenCalledWith(
      { stockId: 'stock-1', quantity: new Prisma.Decimal(2) },
      mockPrisma,
    );
    expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('maps a shared ATP conflict to a staging retry error', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      order_number: 'WO-2026-0001',
    });
    mockPrisma.storageLocation.findFirst.mockResolvedValue({
      id: 'tote-1',
      type: 'staging_tote',
      deletedAt: null,
      site_id: 'site-1',
    });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        workshop_task_id: 'task-1',
        item_no: 'SKU-1',
        catalog_item_id: 'item-1',
        quantity: new Prisma.Decimal(1),
      },
    ]);
    mockPrisma.partsReservation.findMany.mockResolvedValue([
      {
        id: 'reservation-1',
        workshop_task_line_item_id: 'line-1',
        quantity: new Prisma.Decimal(1),
        quantity_received: new Prisma.Decimal(0),
        quantity_staged: new Prisma.Decimal(0),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: 'bin-a',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    mockPrisma.storageLocation.findMany.mockResolvedValue([
      { id: 'bin-a', type: 'bin', deletedAt: null, site_id: 'site-1' },
    ]);
    mockPrisma.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'item-1',
        location_id: 'bin-a',
        quantity_on_hand: new Prisma.Decimal(1),
        quantity_reserved: new Prisma.Decimal(1),
      },
    ]);
    mockAtpService.releaseOnHand.mockRejectedValueOnce(
      new ConflictException('Cannot release more than reserved quantity'),
    );

    await expect(
      service.pickParts('wo-1', {
        destinationLocationId: 'tote-1',
        items: [{ workshopTaskLineItemId: 'line-1', quantity: 1 }],
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'WORKSHOP_PICK_CHANGED_CONCURRENTLY',
        message: expect.stringMatching(
          /Inventory ATP changed before staging stock/,
        ),
      }),
    });

    expect(mockLedgerService.recordTransactions).not.toHaveBeenCalled();
  });
});
