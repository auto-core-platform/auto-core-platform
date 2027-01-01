import { formatLocalDate } from '../workshop/workshop-planner.time.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { LocationType, Prisma, StockTransferStatus } from '@prisma/client';
import { LedgerService } from '../inventory/ledger.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { StockTransferService } from './stock-transfer.service.js';
import { StockTransferCommitService } from './stock-transfer-commit.service.js';
import { attachLineBins, type LineBinsHost } from './stock-transfer-bins.js';
import {
  hashCommandRequest,
  redactStoredCommandResponse,
  serializeStockTransfer,
} from './stock-transfer-serializer.js';
import {
  ApproveStockTransferDto,
  ReceiveStockTransferDto,
  ReturnDisposition,
  ReturnStockTransferDto,
  ShipStockTransferDto,
} from './dto/stock-transfer.dto.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

const tenantId = 'tenant-1';
const userId = 'user-1';
const fromSiteId = 'site-from';
const toSiteId = 'site-to';
const thirdSiteId = 'site-third';
const transferId = 'transfer-1';
const itemId = 'item-1';
const sourceBinId = 'bin-1';
const destBinId = 'bin-2';
const transitLocationId = 'transit-1';
const validationLineId = '550e8400-e29b-41d4-a716-446655440000';
const validationLocationId = '550e8400-e29b-41d4-a716-446655440001';

function decimal(value: string) {
  return new Prisma.Decimal(value);
}

function buildLine(overrides: Record<string, unknown> = {}) {
  return {
    id: 'line-1',
    tenant_id: tenantId,
    transfer_id: transferId,
    from_site_id: fromSiteId,
    to_site_id: toSiteId,
    catalog_item_id: itemId,
    source_location_id: null,
    dest_location_id: null,
    requested_qty: decimal('5'),
    approved_qty: decimal('0'),
    shipped_qty: decimal('0'),
    received_qty: decimal('0'),
    returning_qty: decimal('0'),
    blocked_qty: decimal('0'),
    wrong_item_note: null,
    returned_qty: decimal('0'),
    missing_qty: decimal('0'),
    lost_qty: decimal('0'),
    ...overrides,
  };
}

function buildTransfer(overrides: Record<string, unknown> = {}) {
  return {
    id: transferId,
    tenant_id: tenantId,
    transfer_number: 'TR-2026-0001',
    from_site_id: fromSiteId,
    to_site_id: toSiteId,
    status: StockTransferStatus.REQUESTED,
    version: 1,
    requested_by_user_id: userId,
    approved_by_user_id: null,
    shipped_by_user_id: null,
    received_by_user_id: null,
    reject_reason: null,
    cancel_reason: null,
    return_reason: null,
    note: null,
    needed_by: null,
    workshop_order_id: null,
    workshop_order: null,
    createdAt: new Date('2026-09-14T10:00:00.000Z'),
    updatedAt: new Date('2026-09-14T10:00:00.000Z'),
    from_site: { name: 'Wien' },
    to_site: { name: 'Graz' },
    lines: [buildLine()],
    ...overrides,
  };
}

function buildTransactionClient() {
  return {
    $queryRaw: jest.fn(),
    user: {
      findFirst: jest.fn(),
    },
    siteMembership: {
      findMany: jest.fn(),
    },
    site: {
      findMany: jest.fn(),
    },
    stockTransfer: {
      findFirst: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      count: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    stockTransferLine: {
      findMany: jest.fn(),
      findFirstOrThrow: jest.fn(),
      updateMany: jest.fn(),
    },
    stockTransferCommand: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    inventoryTransaction: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    catalogItem: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findFirstOrThrow: jest.fn(),
    },
    workshopOrder: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    workshopTask: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    storageLocation: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    inventoryStock: {
      findMany: jest.fn(),
    },
    stockTransferReservation: {
      findMany: jest.fn().mockResolvedValue([]),
      createMany: jest.fn(),
      updateManyAndReturn: jest.fn().mockResolvedValue([]),
    },
    financeSettings: {
      upsert: jest.fn(),
      update: jest.fn(),
    },
  };
}

describe('StockTransferService', () => {
  const tenantContext = {
    getTenantId: jest.fn(),
    getAuthenticatedUser: jest.fn(),
    setAuthenticatedUser: jest.fn(),
    setPublicEstimateApprovalTenant: jest.fn(),
    setPublicOnlineBookingTenant: jest.fn(),
    setTenantIdForWorker: jest.fn(),
    getRequiredTenantId: jest.fn(),
  };
  const ledgerService = {
    recordTransactions: jest.fn(),
  } as unknown as Pick<LedgerService, 'recordTransactions'>;
  const realtimeService = {
    emitStockTransferUpdated: jest.fn(),
  } as unknown as Pick<DashboardRealtimeService, 'emitStockTransferUpdated'>;
  const notificationOutbox = { enqueueInTx: jest.fn() };
  const pushNotifier = {
    enqueueInTx: jest.fn().mockResolvedValue([]),
    wakeUp: jest.fn(),
  };
  const atpService = {
    reserveOnHand: jest.fn(),
    changeReservedMany: jest.fn(),
  };

  let prisma: ReturnType<typeof buildTransactionClient> & {
    $transaction: jest.Mock;
  };
  let tx: ReturnType<typeof buildTransactionClient>;
  let service: StockTransferService;

  beforeEach(() => {
    jest.clearAllMocks();
    tx = buildTransactionClient();
    prisma = Object.assign(buildTransactionClient(), {
      $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    });

    tenantContext.getTenantId.mockResolvedValue(tenantId);
    tenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'firebase-1',
      email: 'clerk@example.com',
      tenantId,
      role: 'SALES',
    });

    prisma.user.findFirst.mockResolvedValue({ id: userId });
    prisma.stockTransfer.findFirst.mockResolvedValue(buildTransfer());
    prisma.stockTransferCommand.findFirst.mockResolvedValue(null);
    prisma.siteMembership.findMany.mockResolvedValue([
      {
        site_id: fromSiteId,
        tenantMember: memberRow('SALES'),
        user: { firebaseUid: 'firebase-1' },
      },
      {
        site_id: toSiteId,
        tenantMember: memberRow('SALES'),
        user: { firebaseUid: 'firebase-1' },
      },
    ]);

    tx.$queryRaw.mockResolvedValue([]);
    tx.site.findMany.mockResolvedValue([
      { id: fromSiteId, is_active: true, legal_entity_id: 'gmbh-1' },
      { id: toSiteId, is_active: true, legal_entity_id: 'gmbh-1' },
    ]);
    tx.financeSettings.upsert.mockResolvedValue({});
    tx.financeSettings.update.mockResolvedValue({
      next_stock_transfer_number: 2,
      stock_transfer_prefix: 'TR-2026-',
    });
    tx.stockTransferCommand.findUnique.mockResolvedValue(null);
    tx.stockTransferCommand.create.mockResolvedValue({});
    tx.storageLocation.findFirst.mockResolvedValue({
      id: transitLocationId,
      site_id: fromSiteId,
      type: LocationType.in_transit,
      is_system: true,
      deletedAt: null,
    });
    tx.stockTransferLine.findFirstOrThrow.mockResolvedValue({
      catalog_item_id: itemId,
      approved_qty: decimal('5'),
    });
    tx.catalogItem.findFirstOrThrow.mockResolvedValue({
      cost_price: decimal('12.50'),
    });
    tx.catalogItem.findMany.mockResolvedValue([
      { id: itemId, cost_price: decimal('12.50') },
    ]);
    tx.inventoryTransaction.findMany.mockResolvedValue([]);
    tx.inventoryStock.findMany.mockResolvedValue([]);
    // Every requested line matches, however many lines share one statement.
    tx.stockTransferLine.updateMany.mockImplementation(
      ({ where }: { where: { id: string | { in: string[] } } }) =>
        Promise.resolve({
          count: typeof where.id === 'string' ? 1 : where.id.in.length,
        }),
    );
    tx.stockTransfer.updateMany.mockResolvedValue({ count: 1 });

    (ledgerService.recordTransactions as jest.Mock).mockResolvedValue(
      undefined,
    );
    jest
      .mocked(realtimeService.emitStockTransferUpdated)
      .mockResolvedValue(undefined);

    service = new StockTransferService(
      prisma as never,
      tenantContext,
      ledgerService as never,
      realtimeService as never,
      notificationOutbox as never,
      pushNotifier as never,
      atpService as never,
    );
  });

  describe('commit boundary', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    function prepareAction(action: string) {
      prisma.siteMembership.findMany.mockResolvedValue([
        {
          site_id: fromSiteId,
          tenantMember: memberRow('OWNER'),
          user: { id: 'db-user-1', firebaseUid: 'firebase-1' },
        },
        {
          site_id: toSiteId,
          tenantMember: memberRow('OWNER'),
          user: { id: 'db-user-2', firebaseUid: 'firebase-2' },
        },
      ]);
      const line = buildLine({
        approved_qty: decimal('5'),
        shipped_qty: decimal('5'),
        source_location_id: sourceBinId,
      });
      const status =
        action === 'ship'
          ? StockTransferStatus.APPROVED
          : action === 'receive' || action === 'return'
            ? StockTransferStatus.SHIPPED
            : StockTransferStatus.REQUESTED;
      tx.stockTransfer.findFirst.mockResolvedValue(
        buildTransfer({ status, lines: [line] }),
      );
      tx.stockTransfer.create.mockResolvedValue(buildTransfer());
      tx.stockTransferLine.findMany.mockResolvedValue([line]);
      tx.storageLocation.findMany.mockImplementation(({ where }) =>
        Promise.resolve(
          where.id.in.map((id: string) => ({
            id,
            site_id: id === destBinId ? toSiteId : fromSiteId,
            type: LocationType.bin,
            deletedAt: null,
          })),
        ),
      );
      tx.inventoryStock.findMany.mockResolvedValue([
        {
          id: 'stock-1',
          quantity_on_hand: decimal('5'),
          quantity_reserved: decimal('0'),
        },
      ]);
      tx.$queryRaw.mockResolvedValue([
        {
          id: 'stock-1',
          catalog_item_id: itemId,
          location_id: sourceBinId,
          quantity_on_hand: decimal('10'),
          quantity_reserved: decimal('0'),
        },
      ]);

      const version = { expectedVersion: 1 };
      const actions = {
        create: () =>
          service.create({
            fromSiteId,
            toSiteId,
            lines: [{ catalogItemId: itemId, requestedQty: 5 }],
          }),
        approve: () => service.approve(transferId, version),
        reject: () =>
          service.reject(transferId, { ...version, reason: 'Nicht auf Lager' }),
        cancel: () => service.cancel(transferId, version),
        ship: () =>
          service.ship(transferId, { ...version, lines: [{ id: 'line-1' }] }),
        receive: () =>
          service.receive(transferId, {
            ...version,
            idempotencyKey: 'commit-key',
            lines: [{ id: 'line-1', receiveQty: 1, destLocationId: destBinId }],
          }),
        return: () =>
          service.returnTransfer(transferId, {
            ...version,
            idempotencyKey: 'commit-key',
            reason: 'NOT_ARRIVED' as const,
            lines: [{ id: 'line-1', returnQty: 1 }],
          }),
      };
      return actions[action as keyof typeof actions];
    }

    it.each([
      ['create', 'recipient lookup'],
      ['create', 'emission'],
      ['receive', 'recipient lookup'],
      ['receive', 'emission'],
    ])(
      '%s returns its committed response when post-commit %s fails',
      async (action, failurePoint) => {
        const invoke = prepareAction(action);
        const failure = new Error('Notification unavailable');
        const warning = jest
          .spyOn(Logger.prototype, 'warn')
          .mockImplementation(() => undefined);
        prisma.$transaction.mockImplementation(async (callback) => {
          const committed = await callback(tx);
          if (failurePoint === 'recipient lookup') {
            prisma.siteMembership.findMany.mockRejectedValue(failure);
          } else {
            jest
              .mocked(realtimeService.emitStockTransferUpdated)
              .mockRejectedValue(failure);
          }
          return committed;
        });

        await expect(invoke()).resolves.toMatchObject({
          id: transferId,
          transferNumber: 'TR-2026-0001',
          status:
            action === 'create'
              ? StockTransferStatus.REQUESTED
              : StockTransferStatus.SHIPPED,
          version: 1,
        });

        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(prisma.stockTransferCommand.findFirst).toHaveBeenCalledTimes(
          action === 'create' ? 0 : 1,
        );
        expect(warning).toHaveBeenCalledWith(
          expect.stringContaining('Notification unavailable'),
        );
      },
    );

    it.each([
      'create',
      'approve',
      'reject',
      'cancel',
      'ship',
      'receive',
      'return',
    ])('%s emits only after commit', async (action) => {
      const invoke = prepareAction(action);
      const events: string[] = [];
      prisma.$transaction.mockImplementation(async (callback) => {
        const result = await callback(tx);
        events.push('commit');
        return result;
      });
      jest
        .mocked(realtimeService.emitStockTransferUpdated)
        .mockImplementation(async () => {
          events.push('emit');
        });

      await invoke();

      expect(events).toEqual(['commit', 'emit']);
    });

    it.each([
      'create',
      'approve',
      'reject',
      'cancel',
      'ship',
      'receive',
      'return',
    ])('%s emits nothing when commit fails', async (action) => {
      const invoke = prepareAction(action);
      prisma.$transaction.mockImplementation(async (callback) => {
        await callback(tx);
        throw new Error('Commit failed');
      });

      await expect(invoke()).rejects.toThrow('Commit failed');

      expect(realtimeService.emitStockTransferUpdated).not.toHaveBeenCalled();
    });
  });

  describe.each(['receive', 'return'] as const)(
    '%s replay authorization',
    (action) => {
      const dto = {
        expectedVersion: 1,
        idempotencyKey: 'replay-key',
        reason: 'NOT_ARRIVED' as const,
        lines: [
          {
            id: 'line-1',
            receiveQty: 1,
            returnQty: 1,
            destLocationId: destBinId,
          },
        ],
      };
      const invoke = () =>
        action === 'receive'
          ? service.receive(transferId, dto)
          : service.returnTransfer(transferId, dto);

      it('uses an explicitly tenant-scoped command lookup', async () => {
        const command = {
          request_hash: hashCommandRequest(dto),
          response_body: {
            transfer: serializeStockTransfer(buildTransfer(), {
              includeSourceBin: true,
            }),
          },
        };
        prisma.stockTransferCommand.findUnique.mockRejectedValue(
          new Error('findUnique bypasses tenant isolation'),
        );
        prisma.stockTransferCommand.findFirst.mockResolvedValue(command);

        await expect(invoke()).resolves.toMatchObject({ id: transferId });

        expect(prisma.stockTransferCommand.findFirst).toHaveBeenCalledWith({
          where: {
            tenant_id: tenantId,
            transfer_id: transferId,
            action: action.toUpperCase(),
            idempotency_key: 'replay-key',
          },
        });
      });

      it.each(['matching', 'mismatching', 'missing'])(
        'returns 404 before disclosing a %s command to an outsider',
        async (kind) => {
          prisma.siteMembership.findMany.mockResolvedValue([
            { site_id: thirdSiteId, tenantMember: memberRow('SALES') },
          ]);
          const command =
            kind === 'missing'
              ? null
              : {
                  request_hash:
                    kind === 'matching' ? hashCommandRequest(dto) : 'different',
                  response_body: {},
                };
          prisma.stockTransferCommand.findUnique.mockResolvedValue(command);
          prisma.stockTransferCommand.findFirst.mockResolvedValue(command);
          tx.stockTransfer.findFirst.mockResolvedValue(buildTransfer());

          await expect(invoke()).rejects.toBeInstanceOf(NotFoundException);

          expect(prisma.stockTransferCommand.findFirst).not.toHaveBeenCalled();
          expect(prisma.stockTransferCommand.findUnique).not.toHaveBeenCalled();
          expect(prisma.$transaction).not.toHaveBeenCalled();
        },
      );

      it('authorizes access again before disclosing a winner hash mismatch', async () => {
        prisma.stockTransfer.findFirst
          .mockResolvedValueOnce(buildTransfer())
          .mockResolvedValue(null);
        const winner = { request_hash: 'different', response_body: {} };
        prisma.stockTransferCommand.findUnique
          .mockResolvedValueOnce(null)
          .mockResolvedValue(winner);
        prisma.stockTransferCommand.findFirst
          .mockResolvedValueOnce(null)
          .mockResolvedValue(winner);
        prisma.$transaction.mockRejectedValue(
          new ConflictException('Version conflict'),
        );

        await expect(invoke()).rejects.toBeInstanceOf(NotFoundException);
      });
    },
  );

  describe('multiline stock movements', () => {
    function prepareMovement(action: 'ship' | 'receive' | 'return' | 'accept') {
      const lines = [
        buildLine({
          approved_qty: decimal('2'),
          shipped_qty: decimal('2'),
          source_location_id: sourceBinId,
        }),
        buildLine({
          id: 'line-2',
          catalog_item_id: 'item-2',
          approved_qty: decimal('3'),
          shipped_qty: decimal('3'),
          source_location_id: 'source-2',
        }),
        buildLine({
          id: 'line-3',
          approved_qty: decimal('4'),
          shipped_qty: decimal('4'),
          source_location_id: 'source-2',
        }),
      ];
      if (action === 'accept') {
        for (const line of lines) line.returning_qty = decimal('1');
      }
      tx.stockTransfer.findFirst.mockResolvedValue(
        buildTransfer({
          status:
            action === 'ship'
              ? StockTransferStatus.APPROVED
              : StockTransferStatus.SHIPPED,
          lines,
        }),
      );
      tx.stockTransferLine.findMany.mockResolvedValue(lines);
      tx.stockTransferLine.findFirstOrThrow.mockImplementation(({ where }) =>
        Promise.resolve(lines.find((line) => line.id === where.id)),
      );
      const items = [
        { id: itemId, cost_price: decimal('12.50') },
        { id: 'item-2', cost_price: decimal('0') },
      ];
      tx.catalogItem.findMany.mockResolvedValue(items);
      tx.catalogItem.findFirstOrThrow.mockImplementation(({ where }) =>
        Promise.resolve(items.find((item) => item.id === where.id)),
      );
      tx.storageLocation.findMany.mockImplementation(({ where }) =>
        Promise.resolve(
          where.id.in.map((id: string) => ({
            id,
            site_id: id === destBinId ? toSiteId : fromSiteId,
            type: LocationType.bin,
            deletedAt: null,
          })),
        ),
      );
      const stocks = lines.map((line) => ({
        id: `stock-${line.id}`,
        catalog_item_id: line.catalog_item_id,
        location_id: line.source_location_id,
        quantity_on_hand: decimal('20'),
        quantity_reserved: decimal('1'),
      }));
      tx.inventoryStock.findMany.mockResolvedValue(stocks);
      tx.$queryRaw.mockResolvedValue(stocks);
      const shipMovements = [
        {
          item_id: itemId,
          location_id: sourceBinId,
          cost_basis: decimal('10.25'),
          seq: 1,
        },
        {
          item_id: 'item-2',
          location_id: 'source-2',
          cost_basis: decimal('0'),
          seq: 2,
        },
        { item_id: itemId, location_id: 'source-2', cost_basis: null, seq: 3 },
        {
          item_id: itemId,
          location_id: sourceBinId,
          cost_basis: decimal('999'),
          seq: 4,
        },
      ];
      tx.inventoryTransaction.findMany.mockResolvedValue(shipMovements);
      tx.inventoryTransaction.findFirst.mockImplementation(({ where }) =>
        Promise.resolve(
          shipMovements.find(
            (movement) =>
              movement.item_id === where.item_id &&
              movement.location_id === where.location_id,
          ),
        ),
      );

      const version = { expectedVersion: 1, idempotencyKey: 'multiline-key' };
      const actions = {
        ship: () =>
          service.ship(transferId, {
            ...version,
            lines: lines.map((line) => ({ id: line.id })),
          }),
        receive: () =>
          service.receive(transferId, {
            ...version,
            lines: lines.map((line) => ({
              id: line.id,
              receiveQty: 1,
              destLocationId: destBinId,
            })),
          }),
        return: () =>
          service.returnTransfer(transferId, {
            ...version,
            reason: 'WRONG_DELIVERY' as const,
            lines: lines.map((line) => ({ id: line.id, returnQty: 1 })),
          }),
        accept: () =>
          service.acceptReturn(transferId, {
            ...version,
            lines: lines.map((line) => ({
              id: line.id,
              acceptQty: 1,
              disposition: ReturnDisposition.RESTOCK,
              locationId: sourceBinId,
            })),
          }),
      };
      return actions[action];
    }

    it('ships from loaded lines with one catalog cost fetch', async () => {
      await prepareMovement('ship')();

      const [movements] = (ledgerService.recordTransactions as jest.Mock).mock
        .calls[0] as [Array<Record<string, unknown>>];
      expect(
        movements.map(({ itemId, costBasis, quantity }) => ({
          itemId,
          costBasis,
          quantity,
        })),
      ).toEqual([
        { itemId, costBasis: 12.5, quantity: -2 },
        { itemId, costBasis: 12.5, quantity: 2 },
        { itemId: 'item-2', costBasis: 0, quantity: -3 },
        { itemId: 'item-2', costBasis: 0, quantity: 3 },
        { itemId, costBasis: 12.5, quantity: -4 },
        { itemId, costBasis: 12.5, quantity: 4 },
      ]);
      expect(tx.catalogItem.findMany).toHaveBeenCalledWith({
        where: { tenant_id: tenantId, id: { in: [itemId, 'item-2'] } },
        select: { id: true, cost_price: true },
      });
      expect(tx.catalogItem.findMany).toHaveBeenCalledTimes(1);
      expect(tx.stockTransferLine.findFirstOrThrow).not.toHaveBeenCalled();
      expect(tx.catalogItem.findFirstOrThrow).not.toHaveBeenCalled();
    });

    it.each(['receive', 'accept'] as const)(
      '%s prefetches historical costs once, keyed by item and source bin',
      async (action) => {
        await prepareMovement(action)();

        const [movements] = (ledgerService.recordTransactions as jest.Mock).mock
          .calls[0] as [Array<Record<string, unknown>>];
        expect(movements.map(({ costBasis }) => costBasis)).toEqual([
          10.25,
          10.25,
          0,
          0,
          null,
          null,
        ]);
        expect(tx.inventoryTransaction.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              tenant_id: tenantId,
              site_id: fromSiteId,
              stock_transfer_id: transferId,
              type: 'TRANSFER_OUT',
            }),
            orderBy: { seq: 'asc' },
          }),
        );
        expect(tx.inventoryTransaction.findMany).toHaveBeenCalledTimes(1);
        expect(tx.inventoryTransaction.findFirst).not.toHaveBeenCalled();
        expect(tx.catalogItem.findMany).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['ship', 3],
      ['receive', 1],
      ['return', 1],
      ['accept', 3],
    ] as const)(
      '%s writes lines with equal values in one statement (%i statements for 3 lines)',
      async (action, statements) => {
        await prepareMovement(action)();

        expect(tx.stockTransferLine.updateMany).toHaveBeenCalledTimes(
          statements,
        );
      },
    );

    it.each(['ship', 'receive', 'return', 'accept'] as const)(
      '%s rolls back on a guarded line conflict before ledger writes',
      async (action) => {
        const invoke = prepareMovement(action);
        tx.stockTransferLine.updateMany
          .mockResolvedValueOnce({ count: 1 })
          .mockResolvedValueOnce({ count: 0 });

        await expect(invoke()).rejects.toBeInstanceOf(ConflictException);

        expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
        expect(realtimeService.emitStockTransferUpdated).not.toHaveBeenCalled();
      },
    );
  });

  describe('create', () => {
    const createDto = {
      fromSiteId,
      toSiteId,
      lines: [{ catalogItemId: itemId, requestedQty: 5 }],
    };

    it.each(['MOVE-VIE-', 'TR-2025-', ''])(
      'preserves configured prefix %s when allocating a number',
      async (prefix) => {
        tx.catalogItem.findMany.mockResolvedValue([{ id: itemId }]);
        tx.financeSettings.update.mockImplementation(({ data }) =>
          Promise.resolve({
            next_stock_transfer_number: 43,
            stock_transfer_prefix: data.stock_transfer_prefix ?? prefix,
          }),
        );
        tx.stockTransfer.create.mockImplementation(({ data }) =>
          Promise.resolve(
            buildTransfer({ transfer_number: data.transfer_number }),
          ),
        );

        const result = await service.create(createDto);

        expect(result.transferNumber).toBe(`${prefix}0042`);
      },
    );

    it('resolves the {YYYY} prefix with the issue year (AUT-1631)', async () => {
      jest.useFakeTimers({ now: new Date('2027-01-02T12:00:00.000Z') });
      try {
        tx.catalogItem.findMany.mockResolvedValue([{ id: itemId }]);
        tx.financeSettings.update.mockResolvedValue({
          next_stock_transfer_number: 43,
          stock_transfer_prefix: 'TR-{YYYY}-',
        });
        tx.stockTransfer.create.mockImplementation(({ data }) =>
          Promise.resolve(
            buildTransfer({ transfer_number: data.transfer_number }),
          ),
        );

        const result = await service.create(createDto);

        expect(result.transferNumber).toBe('TR-2027-0042');
      } finally {
        jest.useRealTimers();
      }
    });

    it('AUT-2553: rejects a fractional quantity of a piece item', async () => {
      tx.catalogItem.findMany.mockResolvedValue([{ id: itemId, unit: 'pcs' }]);

      await expect(
        service.create({
          ...createDto,
          lines: [{ catalogItemId: itemId, requestedQty: 0.5 }],
        }),
      ).rejects.toMatchObject({
        response: { code: 'STOCK_QUANTITY_NOT_WHOLE' },
      });
      expect(tx.stockTransfer.create).not.toHaveBeenCalled();
    });

    it('AUT-2553: accepts a fractional quantity of a litre item', async () => {
      tx.catalogItem.findMany.mockResolvedValue([{ id: itemId, unit: 'l' }]);
      tx.stockTransfer.create.mockResolvedValue(buildTransfer());

      const result = await service.create({
        ...createDto,
        lines: [{ catalogItemId: itemId, requestedQty: 2.5 }],
      });

      expect(result.status).toBe(StockTransferStatus.REQUESTED);
    });

    it('creates a REQUESTED transfer and assigns a tenant-wide number (ruling 52)', async () => {
      tx.catalogItem.findMany.mockResolvedValue([{ id: itemId }]);
      tx.stockTransfer.create.mockResolvedValue(buildTransfer());

      const result = await service.create(createDto);

      expect(result.status).toBe(StockTransferStatus.REQUESTED);
      expect(result.version).toBe(1);
      expect(tx.financeSettings.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            next_stock_transfer_number: { increment: 1 },
          }),
        }),
      );
      expect(tx.stockTransfer.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'REQUESTED',
            requested_by_user_id: userId,
          }),
        }),
      );
      expect(realtimeService.emitStockTransferUpdated).toHaveBeenCalledWith(
        tenantId,
        expect.objectContaining({ action: 'CREATED', fromSiteId, toSiteId }),
      );
    });

    it('hands the database user id with each socket recipient (AUT-2688)', async () => {
      prisma.siteMembership.findMany.mockResolvedValue([
        {
          site_id: fromSiteId,
          user: { id: 'db-user-1', firebaseUid: 'firebase-1' },
        },
        {
          site_id: toSiteId,
          user: { id: 'db-user-2', firebaseUid: 'firebase-2' },
        },
      ]);
      const commitService = new StockTransferCommitService(
        prisma as never,
        tenantContext,
        realtimeService as never,
        notificationOutbox as never,
        pushNotifier as never,
      );
      await commitService.emitTransferUpdated(
        tenantId,
        'UPDATED',
        buildTransfer(),
      );
      const [, input] = jest.mocked(realtimeService.emitStockTransferUpdated)
        .mock.calls[0];
      expect(input.recipients).toEqual([
        {
          firebaseUid: 'firebase-1',
          userId: 'db-user-1',
          includeSourceBin: true,
        },
        {
          firebaseUid: 'firebase-2',
          userId: 'db-user-2',
          includeSourceBin: false,
        },
      ]);
    });

    // AUT-466: MAIN <-> GRZ (same GmbH) failed with a 500 because the nested
    // line create also carried the composite-relation columns. Lock the payload
    // shape for both directions, with and without an optional source bin.
    it.each([
      {
        direction: 'from -> to',
        fromId: fromSiteId,
        toId: toSiteId,
        sourceLocationId: undefined,
      },
      {
        direction: 'to -> from',
        fromId: toSiteId,
        toId: fromSiteId,
        sourceLocationId: undefined,
      },
      {
        direction: 'from -> to with a source bin',
        fromId: fromSiteId,
        toId: toSiteId,
        sourceLocationId: sourceBinId,
      },
      {
        direction: 'to -> from with a source bin',
        fromId: toSiteId,
        toId: fromSiteId,
        sourceLocationId: sourceBinId,
      },
    ])(
      'nests only item, quantity and optional bin under the transfer ($direction)',
      async ({ fromId, toId, sourceLocationId }) => {
        tx.catalogItem.findMany.mockResolvedValue([{ id: itemId }]);
        tx.storageLocation.findMany.mockResolvedValue([
          {
            id: sourceBinId,
            site_id: fromId,
            type: LocationType.bin,
            deletedAt: null,
          },
        ]);
        tx.stockTransfer.create.mockResolvedValue(buildTransfer());

        await service.create({
          fromSiteId: fromId,
          toSiteId: toId,
          lines: [
            {
              catalogItemId: itemId,
              requestedQty: 2,
              ...(sourceLocationId ? { sourceLocationId } : {}),
            },
          ],
        });

        expect(tx.stockTransfer.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              from_site_id: fromId,
              to_site_id: toId,
              lines: {
                create: [
                  {
                    catalog_item_id: itemId,
                    requested_qty: 2,
                    ...(sourceLocationId
                      ? { source_location_id: sourceLocationId }
                      : {}),
                  },
                ],
              },
            }),
          }),
        );
      },
    );

    it('rejects transfers between sites of different legal entities with 422 (ruling 25)', async () => {
      tx.site.findMany.mockResolvedValue([
        { id: fromSiteId, is_active: true, legal_entity_id: 'gmbh-1' },
        { id: toSiteId, is_active: true, legal_entity_id: 'gmbh-2' },
      ]);

      await expect(service.create(createDto)).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
    });

    // Relative to the real clock: the rule compares with today in the site zone.
    // "Today" is the Vienna calendar day (mock sites carry no timezone), not the UTC day.
    const dayOffset = (days: number) =>
      formatLocalDate(
        new Date(Date.now() + days * 86_400_000),
        'Europe/Vienna',
      );
    const futureDay = dayOffset(3);

    it('rejects a needed-by date before today with a coded 400 (AUT-2687)', async () => {
      tx.catalogItem.findMany.mockResolvedValue([{ id: itemId }]);

      await expect(
        service.create({ ...createDto, neededBy: dayOffset(-2) }),
      ).rejects.toMatchObject({
        status: 400,
        response: expect.objectContaining({
          code: 'STOCK_TRANSFER_NEEDED_BY_IN_PAST',
        }),
      });
      expect(tx.stockTransfer.create).not.toHaveBeenCalled();
    });

    it('accepts a needed-by date of today (AUT-2687)', async () => {
      tx.catalogItem.findMany.mockResolvedValue([{ id: itemId }]);
      tx.stockTransfer.create.mockResolvedValue(buildTransfer({}));

      const result = await service.create({
        ...createDto,
        neededBy: dayOffset(0),
      });

      expect(tx.stockTransfer.create).toHaveBeenCalledTimes(1);
      expect(result.status).toBe('REQUESTED');
    });

    it('stores note, needed-by date and workshop order of the same tenant (AUT-1670)', async () => {
      tx.catalogItem.findMany.mockResolvedValue([{ id: itemId }]);
      tx.workshopOrder.findFirst.mockResolvedValue({ id: 'order-1' });
      tx.workshopOrder.findMany.mockResolvedValue([
        { id: 'order-1', order_number: 'WO-1001' },
      ]);
      tx.stockTransfer.create.mockImplementation(({ data }) =>
        Promise.resolve(
          buildTransfer({
            note: data.note,
            needed_by: data.needed_by,
            workshop_order_id: data.workshop_order_id,
          }),
        ),
      );

      const result = await service.create({
        ...createDto,
        note: '  Kunde holt morgen ab  ',
        neededBy: futureDay,
        workshopOrderId: 'order-1',
      });

      expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: tenantId,
            id: 'order-1',
          }),
        }),
      );
      expect(tx.stockTransfer.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            note: 'Kunde holt morgen ab',
            needed_by: new Date(`${futureDay}T00:00:00.000Z`),
            workshop_order_id: 'order-1',
          }),
        }),
      );
      expect(result).toMatchObject({
        note: 'Kunde holt morgen ab',
        neededBy: futureDay,
        workshopOrderId: 'order-1',
        workshopOrderNumber: 'WO-1001',
      });
    });

    it('rejects a workshop order of another tenant with 400 (AUT-1670)', async () => {
      tx.catalogItem.findMany.mockResolvedValue([{ id: itemId }]);
      tx.workshopOrder.findFirst.mockResolvedValue(null);

      await expect(
        service.create({ ...createDto, workshopOrderId: 'foreign-order' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.stockTransfer.create).not.toHaveBeenCalled();
    });

    it('rejects create when from and to sites are identical', async () => {
      await expect(
        service.create({ ...createDto, toSiteId: fromSiteId }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('a dest-only caller cannot suggest a source bin (ruling 26)', async () => {
      prisma.siteMembership.findMany.mockResolvedValue([
        { site_id: toSiteId, tenantMember: memberRow('SALES') },
      ]);

      await expect(
        service.create({
          ...createDto,
          lines: [
            {
              catalogItemId: itemId,
              requestedQty: 5,
              sourceLocationId: sourceBinId,
            },
          ],
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('rejects inactive endpoint sites with 422 (ruling 41)', async () => {
      tx.site.findMany.mockResolvedValue([
        { id: fromSiteId, is_active: false, legal_entity_id: 'gmbh-1' },
        { id: toSiteId, is_active: true, legal_entity_id: 'gmbh-1' },
      ]);

      await expect(service.create(createDto)).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
    });
  });

  describe('approve', () => {
    beforeEach(() => {
      prisma.siteMembership.findMany.mockResolvedValue([
        {
          site_id: fromSiteId,
          tenantMember: memberRow('OWNER'),
          user: { firebaseUid: 'firebase-1' },
        },
      ]);
    });

    it('AUT-2687: a past neededBy never blocks approving', async () => {
      const pastNeededBy = new Date('2020-01-01T00:00:00.000Z');
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(
          buildTransfer({
            status: StockTransferStatus.REQUESTED,
            needed_by: pastNeededBy,
          }),
        )
        .mockResolvedValueOnce(
          buildTransfer({
            status: StockTransferStatus.APPROVED,
            version: 2,
            needed_by: pastNeededBy,
          }),
        );

      const result = await service.approve(transferId, { expectedVersion: 1 });

      expect(result).toMatchObject({
        status: StockTransferStatus.APPROVED,
        neededBy: '2020-01-01',
      });
    });

    it('expands omitted lines to approved_qty = requested_qty (ruling 27)', async () => {
      const requested = buildTransfer({
        status: StockTransferStatus.REQUESTED,
      });
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(requested)
        .mockResolvedValueOnce(
          buildTransfer({ status: StockTransferStatus.APPROVED, version: 2 }),
        );

      const result = await service.approve(transferId, { expectedVersion: 1 });

      expect(result.status).toBe(StockTransferStatus.APPROVED);
      expect(tx.stockTransferLine.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ approved_qty: decimal('5') }),
        }),
      );
    });

    it.each([
      ['pcs', 0.5, 'STOCK_QUANTITY_NOT_WHOLE'],
      ['set', 0.5, 'STOCK_QUANTITY_NOT_WHOLE'],
      ['l', 2.5, null],
    ])(
      'AUT-2553: approving %s quantity %s (%s)',
      async (unit, approvedQty, code) => {
        const requested = buildTransfer({
          status: StockTransferStatus.REQUESTED,
          lines: [buildLine({ catalog_item: { sku: 'SKU', name: 'N', unit } })],
        });
        tx.stockTransfer.findFirst
          .mockResolvedValueOnce(requested)
          .mockResolvedValueOnce(
            buildTransfer({ status: StockTransferStatus.APPROVED, version: 2 }),
          );
        const result = service.approve(transferId, {
          expectedVersion: 1,
          lines: [{ id: 'line-1', approvedQty }],
        });

        if (code) {
          await expect(result).rejects.toMatchObject({ response: { code } });
          expect(tx.stockTransferLine.updateMany).not.toHaveBeenCalled();
          expect(tx.stockTransfer.updateMany).not.toHaveBeenCalled();
        } else {
          await expect(result).resolves.toMatchObject({
            status: StockTransferStatus.APPROVED,
          });
          expect(tx.stockTransferLine.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({
              data: expect.objectContaining({ approved_qty: decimal('2.5') }),
            }),
          );
        }
      },
    );

    it('rejects a stale expectedVersion with 409', async () => {
      tx.stockTransfer.findFirst.mockResolvedValue(
        buildTransfer({ status: StockTransferStatus.REQUESTED }),
      );

      await expect(
        service.approve(transferId, { expectedVersion: 99 }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('forbids non-admin from-site members (ruling 32)', async () => {
      prisma.siteMembership.findMany.mockResolvedValue([
        {
          site_id: fromSiteId,
          tenantMember: memberRow('SALES'),
          user: { firebaseUid: 'firebase-1' },
        },
      ]);
      tx.stockTransfer.findFirst.mockResolvedValue(
        buildTransfer({ status: StockTransferStatus.REQUESTED }),
      );

      await expect(
        service.approve(transferId, { expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('returns 404 when the caller has no membership on either site (ruling 43)', async () => {
      prisma.siteMembership.findMany.mockResolvedValue([]);
      tx.stockTransfer.findFirst.mockResolvedValue(
        buildTransfer({ status: StockTransferStatus.REQUESTED }),
      );
      await expect(
        service.approve(transferId, { expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an approvedQty above the requested quantity with 422', async () => {
      tx.stockTransfer.findFirst.mockResolvedValue(
        buildTransfer({ status: StockTransferStatus.REQUESTED }),
      );

      await expect(
        service.approve(transferId, {
          expectedVersion: 1,
          lines: [{ id: 'line-1', approvedQty: 99 }],
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });
  });

  describe('ship', () => {
    const shipDto = {
      expectedVersion: 1,
      lines: [{ id: 'line-1', sourceLocationId: sourceBinId }],
    };

    beforeEach(() => {
      const approved = buildTransfer({
        status: StockTransferStatus.APPROVED,
        lines: [
          buildLine({
            requested_qty: decimal('5'),
            approved_qty: decimal('5'),
            source_location_id: null,
          }),
        ],
      });
      const shipped = buildTransfer({
        status: StockTransferStatus.SHIPPED,
        version: 2,
        lines: [
          buildLine({
            approved_qty: decimal('5'),
            shipped_qty: decimal('5'),
            source_location_id: sourceBinId,
          }),
        ],
      });
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(approved)
        .mockResolvedValue(shipped);
      tx.storageLocation.findMany.mockResolvedValue([
        {
          id: sourceBinId,
          site_id: fromSiteId,
          type: LocationType.bin,
          deletedAt: null,
        },
      ]);
      tx.inventoryStock.findMany.mockResolvedValue([{ id: 'stock-1' }]);
      tx.$queryRaw.mockResolvedValue([
        {
          id: 'stock-1',
          catalog_item_id: itemId,
          location_id: sourceBinId,
          quantity_on_hand: decimal('10'),
          quantity_reserved: decimal('2'),
        },
      ]);
    });

    it('notifies the destination site once with the line count (AUT-1682)', async () => {
      notificationOutbox.enqueueInTx.mockClear();

      await service.ship(transferId, shipDto);

      expect(notificationOutbox.enqueueInTx).toHaveBeenCalledTimes(1);
      expect(notificationOutbox.enqueueInTx).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          tenantId,
          eventType: 'STOCK_TRANSFER_SHIPPED',
          recipientKey: `site:${toSiteId}`,
          payload: expect.objectContaining({ lineCount: 1 }),
        }),
      );
    });

    it('reports a source bin of another site as wrong site, not as frozen (AUT-2690)', async () => {
      tx.stockTransfer.findFirst.mockReset();
      tx.stockTransfer.findFirst.mockResolvedValue(
        buildTransfer({
          status: StockTransferStatus.APPROVED,
          lines: [
            buildLine({
              approved_qty: decimal('5'),
              source_location_id: 'bin-set-on-line',
            }),
          ],
        }),
      );
      tx.storageLocation.findMany.mockResolvedValue([
        {
          id: sourceBinId,
          site_id: 'other-site',
          type: LocationType.bin,
          deletedAt: null,
        },
      ]);

      await expect(service.ship(transferId, shipDto)).rejects.toMatchObject({
        response: { code: 'STOCK_TRANSFER_BIN_WRONG_SITE' },
      });
      expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
    });

    it('still reports a different bin of the right site as frozen (AUT-2690)', async () => {
      tx.stockTransfer.findFirst.mockReset();
      tx.stockTransfer.findFirst.mockResolvedValue(
        buildTransfer({
          status: StockTransferStatus.APPROVED,
          lines: [
            buildLine({
              approved_qty: decimal('5'),
              source_location_id: 'bin-set-on-line',
            }),
          ],
        }),
      );

      await expect(service.ship(transferId, shipDto)).rejects.toMatchObject({
        response: { code: 'STOCK_TRANSFER_SOURCE_BIN_FROZEN' },
      });
    });

    it('writes one paired ledger movement against the in-transit location (ruling 34)', async () => {
      const result = await service.ship(transferId, shipDto);

      expect(result.status).toBe(StockTransferStatus.SHIPPED);
      expect(ledgerService.recordTransactions).toHaveBeenCalledTimes(1);
      const [recorded, , options] = (
        ledgerService.recordTransactions as jest.Mock
      ).mock.calls[0];
      expect(recorded).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            locationId: sourceBinId,
            type: 'TRANSFER_OUT',
            quantity: -5,
            stockTransferId: transferId,
          }),
          expect.objectContaining({
            locationId: transitLocationId,
            type: 'TRANSFER_IN',
            quantity: 5,
            stockTransferId: transferId,
          }),
        ]),
      );
      expect(options.allowedLocationTypes.has(LocationType.in_transit)).toBe(
        true,
      );
      expect(options.allowedLocationTypes.has(LocationType.bin)).toBe(true);
      expect(options.allowedLocationTypes.has(LocationType.warehouse)).toBe(
        false,
      );
    });

    it('ships zero-approved lines with zero quantity, no source bin, and no ledger pair', async () => {
      const zeroApprovedItemId = 'item-zero-approved';
      tx.stockTransfer.findFirst.mockReset();
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(
          buildTransfer({
            status: StockTransferStatus.APPROVED,
            lines: [
              buildLine({
                approved_qty: decimal('5'),
                source_location_id: null,
              }),
              buildLine({
                id: 'line-zero-approved',
                catalog_item_id: zeroApprovedItemId,
                approved_qty: decimal('0'),
                source_location_id: sourceBinId,
              }),
            ],
          }),
        )
        .mockResolvedValue(
          buildTransfer({
            status: StockTransferStatus.SHIPPED,
            version: 2,
            lines: [
              buildLine({
                shipped_qty: decimal('5'),
                approved_qty: decimal('5'),
                source_location_id: sourceBinId,
              }),
              buildLine({
                id: 'line-zero-approved',
                catalog_item_id: zeroApprovedItemId,
                approved_qty: decimal('0'),
                shipped_qty: decimal('0'),
                source_location_id: null,
              }),
            ],
          }),
        );

      const result = await service.ship(transferId, shipDto);

      expect(result.lines[1]).toMatchObject({
        shippedQty: '0',
        sourceLocationId: null,
      });
      expect(tx.stockTransferLine.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: { in: ['line-zero-approved'] },
          }),
          data: expect.objectContaining({
            shipped_qty: decimal('0'),
            source_location_id: null,
          }),
        }),
      );
      const recorded = (ledgerService.recordTransactions as jest.Mock).mock
        .calls[0][0] as Array<{ itemId: string }>;
      expect(recorded).toHaveLength(2);
      expect(recorded.every((entry) => entry.itemId === itemId)).toBe(true);
    });

    it('rejects shipping when on_hand - reserved is insufficient (ruling 33)', async () => {
      tx.$queryRaw.mockResolvedValue([
        {
          id: 'stock-1',
          catalog_item_id: itemId,
          location_id: sourceBinId,
          quantity_on_hand: decimal('4'),
          quantity_reserved: decimal('2'),
        },
      ]);

      tx.storageLocation.findMany.mockResolvedValue([
        {
          id: sourceBinId,
          code: 'WH-VIE-01-A01',
          site_id: fromSiteId,
          type: LocationType.bin,
          deletedAt: null,
        },
      ]);

      const error = await service.ship(transferId, shipDto).catch((e) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error.getResponse()).toMatchObject({
        code: 'STOCK_TRANSFER_INSUFFICIENT_STOCK',
        lineId: 'line-1',
        locationCode: 'WH-VIE-01-A01',
        available: '2',
      });
    });

    it('requires every positive-approved line to be included (ruling 29)', async () => {
      tx.stockTransfer.findFirst.mockReset();
      tx.stockTransfer.findFirst.mockResolvedValue(
        buildTransfer({
          status: StockTransferStatus.APPROVED,
          lines: [
            buildLine({
              approved_qty: decimal('5'),
              requested_qty: decimal('5'),
            }),
            buildLine({
              id: 'line-2',
              approved_qty: decimal('3'),
              requested_qty: decimal('3'),
            }),
          ],
        }),
      );

      await expect(
        service.ship(transferId, {
          expectedVersion: 1,
          lines: [{ id: 'line-1', sourceLocationId: sourceBinId }],
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('rejects duplicate line ids with 422 (ruling 27)', async () => {
      await expect(
        service.ship(transferId, {
          expectedVersion: 1,
          lines: [{ id: 'line-1' }, { id: 'line-1' }],
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });
  });

  describe('receive', () => {
    const receiveDto = {
      expectedVersion: 1,
      idempotencyKey: 'key-1',
      lines: [{ id: 'line-1', receiveQty: 5, destLocationId: destBinId }],
    };

    function shippedTransfer() {
      return buildTransfer({
        status: StockTransferStatus.SHIPPED,
        version: 1,
        lines: [
          buildLine({
            requested_qty: decimal('5'),
            approved_qty: decimal('5'),
            shipped_qty: decimal('5'),
            source_location_id: sourceBinId,
          }),
        ],
      });
    }

    beforeEach(() => {
      const shipped = shippedTransfer();
      const settled = buildTransfer({
        status: StockTransferStatus.COMPLETED,
        version: 2,
        lines: [
          buildLine({
            requested_qty: decimal('5'),
            approved_qty: decimal('5'),
            shipped_qty: decimal('5'),
            received_qty: decimal('5'),
            source_location_id: sourceBinId,
            dest_location_id: destBinId,
          }),
        ],
      });
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(shipped)
        .mockResolvedValue(settled);
      tx.storageLocation.findMany.mockResolvedValue([
        {
          id: destBinId,
          site_id: toSiteId,
          type: LocationType.bin,
          deletedAt: null,
        },
      ]);
      tx.stockTransferLine.findMany.mockResolvedValue([
        buildLine({
          shipped_qty: decimal('5'),
          received_qty: decimal('5'),
          source_location_id: sourceBinId,
          dest_location_id: destBinId,
        }),
      ]);
      tx.inventoryStock.findMany.mockResolvedValue([]);
    });

    it.each([
      ['pcs', 0.5, 'STOCK_QUANTITY_NOT_WHOLE'],
      ['set', 0.5, 'STOCK_QUANTITY_NOT_WHOLE'],
      ['l', 2.5, null],
    ])(
      'AUT-2553: receiving %s quantity %s (%s)',
      async (unit, receiveQty, code) => {
        const shipped = shippedTransfer();
        shipped.lines[0] = {
          ...shipped.lines[0],
          catalog_item: { sku: 'SKU', name: 'N', unit },
        } as (typeof shipped.lines)[number];
        tx.stockTransfer.findFirst.mockReset();
        tx.stockTransfer.findFirst
          .mockResolvedValueOnce(shipped)
          .mockResolvedValue(
            buildTransfer({
              status: StockTransferStatus.COMPLETED,
              version: 2,
            }),
          );
        const result = service.receive(transferId, {
          ...receiveDto,
          lines: [{ id: 'line-1', receiveQty, destLocationId: destBinId }],
        });

        if (code) {
          await expect(result).rejects.toMatchObject({ response: { code } });
          expect(tx.stockTransferLine.updateMany).not.toHaveBeenCalled();
          expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
        } else {
          await expect(result).resolves.toBeDefined();
          expect(ledgerService.recordTransactions).toHaveBeenCalled();
        }
      },
    );

    it('receives into the dest bin via the from-site in-transit location (ruling 34/51)', async () => {
      const result = await service.receive(transferId, receiveDto);

      expect(result.status).toBe(StockTransferStatus.COMPLETED);
      const recorded = (ledgerService.recordTransactions as jest.Mock).mock
        .calls[0][0] as Array<Record<string, unknown>>;
      expect(recorded).toHaveLength(2);
      expect(recorded[0]).toMatchObject({
        locationId: transitLocationId,
        type: 'TRANSFER_OUT',
      });
      expect(recorded[1]).toMatchObject({
        locationId: destBinId,
        type: 'TRANSFER_IN',
      });
      expect(tx.stockTransferCommand.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'RECEIVE',
            idempotency_key: 'key-1',
          }),
        }),
      );
    });

    it('replays the stored response for a repeated idempotency key without new ledger writes (ruling 30)', async () => {
      prisma.stockTransfer.findFirst.mockResolvedValue({
        from_site_id: fromSiteId,
        to_site_id: toSiteId,
      });
      prisma.stockTransferCommand.findFirst.mockResolvedValue({
        id: 'command-1',
        tenant_id: tenantId,
        transfer_id: transferId,
        action: 'RECEIVE',
        idempotency_key: 'key-1',
        request_hash: hashCommandRequest(receiveDto),
        response_status: 200,
        response_body: {
          transfer: serializeStockTransfer(shippedTransfer(), {
            includeSourceBin: true,
          }),
        },
        createdAt: new Date(),
      });

      const result = await service.receive(transferId, receiveDto);

      expect(result.id).toBe(transferId);
      expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
    });

    it('returns 404 instead of replaying to a caller outside both transfer sites', async () => {
      prisma.siteMembership.findMany.mockResolvedValue([
        { site_id: thirdSiteId, tenantMember: memberRow('SALES') },
      ]);
      prisma.stockTransfer.findFirst.mockResolvedValue({
        from_site_id: fromSiteId,
        to_site_id: toSiteId,
      });
      prisma.stockTransferCommand.findFirst.mockResolvedValue({
        request_hash: hashCommandRequest(receiveDto),
        response_body: {
          transfer: serializeStockTransfer(shippedTransfer(), {
            includeSourceBin: true,
          }),
        },
      });

      await expect(
        service.receive(transferId, receiveDto),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('redacts source data and does not expose the stored command envelope on destination-only replay', async () => {
      prisma.siteMembership.findMany.mockResolvedValue([
        { site_id: toSiteId, tenantMember: memberRow('SALES') },
      ]);
      prisma.stockTransfer.findFirst.mockResolvedValue({
        from_site_id: fromSiteId,
        to_site_id: toSiteId,
      });
      prisma.stockTransferCommand.findFirst.mockResolvedValue({
        request_hash: hashCommandRequest(receiveDto),
        response_body: {
          action: 'RECEIVE',
          request: receiveDto,
          transfer: serializeStockTransfer(shippedTransfer(), {
            includeSourceBin: true,
          }),
        },
      });

      const result = await service.receive(transferId, receiveDto);

      expect(result.lines[0].sourceLocationId).toBeNull();
      expect(result).not.toHaveProperty('response_body');
    });

    it.each([
      [
        'an OCC conflict',
        new ConflictException(
          'Transfer changed during receiving. Refresh and retry.',
        ),
      ],
      [
        'a P2002 conflict',
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: '7.10.0',
        }),
      ],
    ])('replays the winner response after %s', async (_label, loserError) => {
      const winnerResponse = serializeStockTransfer(
        buildTransfer({ status: StockTransferStatus.COMPLETED, version: 2 }),
        { includeSourceBin: true, viewerUserId: userId },
      );
      prisma.stockTransferCommand.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          request_hash: hashCommandRequest(receiveDto),
          response_body: { transfer: winnerResponse },
        });
      prisma.stockTransfer.findFirst.mockResolvedValue({
        from_site_id: fromSiteId,
        to_site_id: toSiteId,
      });
      prisma.$transaction.mockRejectedValue(loserError);

      await expect(service.receive(transferId, receiveDto)).resolves.toEqual(
        winnerResponse,
      );
    });

    it('keeps the idempotency mismatch conflict after a stale-version loser', async () => {
      prisma.stockTransferCommand.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          request_hash: hashCommandRequest({
            ...receiveDto,
            expectedVersion: 2,
          }),
          response_body: {},
        });
      prisma.$transaction.mockRejectedValue(
        new ConflictException('Version conflict: expected 1, current 2.'),
      );

      await expect(service.receive(transferId, receiveDto)).rejects.toThrow(
        'This idempotency key was already used with a different request body.',
      );
    });

    it('conflicts when the same key is reused with a different body', async () => {
      prisma.stockTransferCommand.findFirst.mockResolvedValue({
        id: 'command-1',
        tenant_id: tenantId,
        transfer_id: transferId,
        action: 'RECEIVE',
        idempotency_key: 'key-1',
        request_hash: hashCommandRequest({ different: true }),
        response_status: 200,
        response_body: {},
        createdAt: new Date(),
      });

      await expect(
        service.receive(transferId, receiveDto),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('freezes the destination bin: a different later destLocationId is 422 (ruling 31)', async () => {
      const frozen = shippedTransfer();
      tx.stockTransfer.findFirst.mockReset();
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce({
          ...frozen,
          lines: [
            buildLine({
              shipped_qty: decimal('5'),
              source_location_id: sourceBinId,
              dest_location_id: 'bin-frozen',
            }),
          ],
        })
        .mockResolvedValue(frozen);

      tx.storageLocation.findMany.mockResolvedValue([
        { id: 'bin-frozen', code: 'WH-GRZ-01-B07' },
      ]);

      const error = await service
        .receive(transferId, {
          ...receiveDto,
          lines: [{ id: 'line-1', receiveQty: 2, destLocationId: destBinId }],
        })
        .catch((e) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error.getResponse()).toMatchObject({
        code: 'STOCK_TRANSFER_DEST_BIN_FROZEN',
        lineId: 'line-1',
        locationCode: 'WH-GRZ-01-B07',
      });
    });

    it('rejects a receive quantity above the outstanding shipped quantity', async () => {
      const over = shippedTransfer();
      tx.stockTransfer.findFirst.mockReset();
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(over)
        .mockResolvedValue(over);

      const error = await service
        .receive(transferId, {
          ...receiveDto,
          lines: [{ id: 'line-1', receiveQty: 6, destLocationId: destBinId }],
        })
        .catch((e) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error.getResponse()).toMatchObject({
        code: 'STOCK_TRANSFER_RECEIVE_EXCEEDS_OUTSTANDING',
        lineId: 'line-1',
        outstanding: '5',
      });
    });

    it('redacts the source bin for a to-site-only receiver (ruling 43)', async () => {
      prisma.siteMembership.findMany.mockResolvedValue([
        {
          site_id: toSiteId,
          tenantMember: memberRow('SALES'),
          user: { firebaseUid: 'firebase-1' },
        },
      ]);
      tx.stockTransfer.findFirst.mockReset();
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(shippedTransfer())
        .mockResolvedValueOnce(
          buildTransfer({
            status: StockTransferStatus.COMPLETED,
            version: 2,
            lines: [
              buildLine({
                shipped_qty: decimal('5'),
                received_qty: decimal('5'),
                source_location_id: sourceBinId,
                dest_location_id: destBinId,
              }),
            ],
          }),
        );

      const result = await service.receive(transferId, receiveDto);

      expect(result.lines[0].sourceLocationId).toBeNull();
      expect(result.lines[0].destLocationId).toBe(destBinId);
    });

    it('a from-site-only member cannot receive (ruling 32)', async () => {
      prisma.siteMembership.findMany.mockResolvedValue([
        { site_id: fromSiteId, tenantMember: memberRow('ADMIN') },
      ]);
      tx.stockTransfer.findFirst.mockResolvedValue(shippedTransfer());

      await expect(
        service.receive(transferId, receiveDto),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('return', () => {
    const returnDto = {
      expectedVersion: 1,
      idempotencyKey: 'key-1',
      reason: 'TRANSPORT_DAMAGE' as const,
      lines: [{ id: 'line-1', returnQty: 3 }],
    };

    beforeEach(() => {
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(
          buildTransfer({
            status: StockTransferStatus.SHIPPED,
            lines: [
              buildLine({
                requested_qty: decimal('5'),
                approved_qty: decimal('5'),
                shipped_qty: decimal('5'),
                source_location_id: sourceBinId,
              }),
            ],
          }),
        )
        .mockResolvedValue(
          buildTransfer({
            status: StockTransferStatus.SHIPPED,
            version: 2,
            lines: [
              buildLine({
                shipped_qty: decimal('5'),
                returned_qty: decimal('2'),
                missing_qty: decimal('0'),
                lost_qty: decimal('0'),
                source_location_id: sourceBinId,
              }),
            ],
          }),
        );
      tx.storageLocation.findMany.mockResolvedValue([
        {
          id: sourceBinId,
          site_id: fromSiteId,
          type: LocationType.bin,
          deletedAt: null,
        },
      ]);
      tx.stockTransferLine.findMany.mockResolvedValue([
        buildLine({ shipped_qty: decimal('5'), returned_qty: decimal('2') }),
      ]);
    });

    it('keeps returned stock in transit: no ledger movement, the line waits for acceptance (AUT-3543)', async () => {
      const result = await service.returnTransfer(transferId, returnDto);

      expect(result.version).toBe(2);
      expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
      expect(tx.stockTransferLine.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { returning_qty: { increment: 3 } },
        }),
      );
      // A deactivated source bin must not block the way back.
      expect(tx.storageLocation.findMany).not.toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ site_id: fromSiteId }),
        }),
      );
    });

    it('stores what was delivered instead only for WRONG_DELIVERY (AUT-3543)', async () => {
      await service.returnTransfer(transferId, {
        ...returnDto,
        reason: 'WRONG_DELIVERY',
        lines: [{ id: 'line-1', returnQty: 1, wrongItemNote: ' OX-204 ' }],
      });

      expect(tx.stockTransferLine.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            returning_qty: { increment: 1 },
            wrong_item_note: 'OX-204',
          },
        }),
      );
    });

    it('stores the return reason on the transfer within the tenant scope (AUT-1677)', async () => {
      await service.returnTransfer(transferId, returnDto);

      expect(tx.stockTransfer.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: tenantId }),
          data: expect.objectContaining({ return_reason: 'TRANSPORT_DAMAGE' }),
        }),
      );
    });

    it('rejects a second partial return with a different reason (AUT-1677)', async () => {
      tx.stockTransfer.findFirst.mockReset();
      tx.stockTransfer.findFirst.mockResolvedValue(
        buildTransfer({
          status: StockTransferStatus.SHIPPED,
          return_reason: 'TRANSPORT_DAMAGE',
          lines: [
            buildLine({
              shipped_qty: decimal('5'),
              returned_qty: decimal('1'),
              missing_qty: decimal('0'),
              lost_qty: decimal('0'),
              source_location_id: sourceBinId,
            }),
          ],
        }),
      );

      await expect(
        service.returnTransfer(transferId, {
          ...returnDto,
          idempotencyKey: 'second-return',
          reason: 'NOT_ARRIVED',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.stockTransfer.updateMany).not.toHaveBeenCalled();
    });

    it('allows a second partial return with the same reason (AUT-1677)', async () => {
      tx.stockTransfer.findFirst.mockReset();
      tx.stockTransfer.findFirst.mockResolvedValue(
        buildTransfer({
          status: StockTransferStatus.SHIPPED,
          return_reason: 'TRANSPORT_DAMAGE',
          lines: [
            buildLine({
              shipped_qty: decimal('5'),
              returned_qty: decimal('1'),
              missing_qty: decimal('0'),
              lost_qty: decimal('0'),
              source_location_id: sourceBinId,
            }),
          ],
        }),
      );

      const result = await service.returnTransfer(transferId, {
        ...returnDto,
        idempotencyKey: 'second-return-same',
        lines: [{ id: 'line-1', returnQty: 1 }],
      });
      expect(result.returnReason).toBe('TRANSPORT_DAMAGE');
      expect(tx.stockTransfer.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ return_reason: 'TRANSPORT_DAMAGE' }),
        }),
      );
    });

    it('allows a from-site OWNER/ADMIN to return (ruling 32)', async () => {
      prisma.siteMembership.findMany.mockResolvedValue([
        {
          site_id: fromSiteId,
          tenantMember: memberRow('OWNER'),
          user: { firebaseUid: 'firebase-1' },
        },
      ]);

      const result = await service.returnTransfer(transferId, returnDto);
      expect(result.version).toBe(2);
    });

    it('forbids a from-site non-admin member', async () => {
      prisma.siteMembership.findMany.mockResolvedValue([
        { site_id: fromSiteId, tenantMember: memberRow('SALES') },
      ]);

      await expect(
        service.returnTransfer(transferId, returnDto),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects a return quantity above the unreceived quantity', async () => {
      tx.stockTransfer.findFirst.mockReset();
      const over = buildTransfer({
        status: StockTransferStatus.SHIPPED,
        lines: [
          buildLine({
            shipped_qty: decimal('5'),
            received_qty: decimal('3'),
            source_location_id: sourceBinId,
          }),
        ],
      });
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(over)
        .mockResolvedValue(over);

      await expect(
        service.returnTransfer(transferId, {
          ...returnDto,
          lines: [{ id: 'line-1', returnQty: 3 }],
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });
  });

  describe('accept return (AUT-3543)', () => {
    function shippedWithReturn(overrides: Record<string, unknown> = {}) {
      const transfer = buildTransfer({
        status: StockTransferStatus.SHIPPED,
        return_reason: 'NOT_ARRIVED',
        lines: [
          buildLine({
            shipped_qty: decimal('5'),
            returning_qty: decimal('3'),
            source_location_id: sourceBinId,
          }),
        ],
        ...overrides,
      });
      tx.stockTransfer.findFirst.mockResolvedValue(transfer);
      tx.stockTransferLine.updateMany.mockResolvedValue({ count: 1 });
      tx.stockTransferLine.findMany.mockResolvedValue(transfer.lines);
      tx.storageLocation.findMany.mockResolvedValue([
        {
          id: sourceBinId,
          site_id: fromSiteId,
          type: LocationType.bin,
          deletedAt: null,
        },
      ]);
    }

    function accept(line: Record<string, unknown> = {}) {
      return service.acceptReturn(transferId, {
        expectedVersion: 1,
        idempotencyKey: 'accept-1',
        lines: [
          {
            id: 'line-1',
            acceptQty: 3,
            disposition: ReturnDisposition.RESTOCK,
            locationId: sourceBinId,
            ...line,
          },
        ],
      });
    }

    it('moves the accepted quantity from transit into the chosen bin', async () => {
      shippedWithReturn();

      await accept();

      const [movements] = (ledgerService.recordTransactions as jest.Mock).mock
        .calls[0] as [Array<Record<string, unknown>>];
      expect(movements).toMatchObject([
        { locationId: transitLocationId, quantity: -3 },
        { locationId: sourceBinId, quantity: 3 },
      ]);
      expect(tx.stockTransferLine.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: tenantId }),
          data: {
            returning_qty: { decrement: 3 },
            returned_qty: { increment: 3 },
          },
        }),
      );
    });

    it('books damaged goods into the blocked location of the source site, creating it once', async () => {
      shippedWithReturn({ return_reason: 'TRANSPORT_DAMAGE' });
      tx.storageLocation.findFirst.mockImplementation(({ where }) =>
        Promise.resolve(
          where.type === LocationType.blocked
            ? null
            : { id: transitLocationId },
        ),
      );
      tx.storageLocation.create.mockResolvedValue({ id: 'blocked-1' });

      await accept({
        disposition: ReturnDisposition.BLOCKED,
        locationId: undefined,
      });

      expect(tx.storageLocation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tenant_id: tenantId,
            site_id: fromSiteId,
            type: LocationType.blocked,
            is_system: true,
          }),
        }),
      );
      const [movements] = (ledgerService.recordTransactions as jest.Mock).mock
        .calls[0] as [Array<Record<string, unknown>>];
      expect(movements[1]).toMatchObject({ locationId: 'blocked-1' });
      expect(tx.stockTransferLine.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ blocked_qty: { increment: 3 } }),
        }),
      );
    });

    it.each([
      [
        'STOCK_TRANSFER_DAMAGED_MUST_BLOCK',
        { return_reason: 'TRANSPORT_DAMAGE' },
        {},
      ],
      ['STOCK_TRANSFER_ACCEPT_EXCEEDS_RETURNING', {}, { acceptQty: 4 }],
      ['STOCK_TRANSFER_ACCEPT_BIN_REQUIRED', {}, { locationId: undefined }],
    ])('rejects with %s', async (code, transfer, line) => {
      shippedWithReturn(transfer);

      await expect(accept(line)).rejects.toMatchObject({
        response: expect.objectContaining({ code }),
      });
      expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
    });

    it('is 403 for a member of the destination site only', async () => {
      shippedWithReturn();
      prisma.siteMembership.findMany.mockResolvedValue([
        { site_id: toSiteId, tenantMember: memberRow('OWNER') },
      ]);

      await expect(accept()).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects a transfer that is no longer SHIPPED', async () => {
      shippedWithReturn({ status: StockTransferStatus.COMPLETED });

      await expect(accept()).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('reject (AUT-1683)', () => {
    beforeEach(() => {
      prisma.siteMembership.findMany.mockResolvedValue([
        {
          site_id: fromSiteId,
          tenantMember: memberRow('OWNER'),
          user: { firebaseUid: 'firebase-1' },
        },
      ]);
    });

    it.each([
      ['a non-admin from-site member', fromSiteId, 'SALES'],
      ['a to-site-only member', toSiteId, 'OWNER'],
    ])(
      '%s gets 403, not the reason error, and nothing is written',
      async (_label, siteId, role) => {
        prisma.siteMembership.findMany.mockResolvedValue([
          {
            site_id: siteId,
            tenantMember: memberRow(role as LegacyRole),
            user: { firebaseUid: 'firebase-1' },
          },
        ]);
        tx.stockTransfer.findFirst.mockResolvedValue(
          buildTransfer({ status: StockTransferStatus.REQUESTED }),
        );

        for (const reason of [undefined, 'Falsches Teil']) {
          await expect(
            service.reject(transferId, { expectedVersion: 1, reason }),
          ).rejects.toBeInstanceOf(ForbiddenException);
        }
        expect(tx.stockTransfer.updateMany).not.toHaveBeenCalled();
      },
    );

    it('keeps answering 409 for a non-REQUESTED transfer without a reason', async () => {
      tx.stockTransfer.findFirst.mockResolvedValue(
        buildTransfer({ status: StockTransferStatus.SHIPPED }),
      );

      await expect(
        service.reject(transferId, { expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it.each([undefined, '', '   '])(
      'requires a reason (%j) with the public code and does not write',
      async (reason) => {
        tx.stockTransfer.findFirst.mockResolvedValueOnce(
          buildTransfer({ status: StockTransferStatus.REQUESTED }),
        );

        await expect(
          service.reject(transferId, { expectedVersion: 1, reason }),
        ).rejects.toMatchObject({
          response: { code: 'STOCK_TRANSFER_REJECT_REASON_REQUIRED' },
        });
        expect(tx.stockTransfer.updateMany).not.toHaveBeenCalled();
      },
    );

    it('stores the trimmed reason', async () => {
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(
          buildTransfer({ status: StockTransferStatus.REQUESTED }),
        )
        .mockResolvedValueOnce(
          buildTransfer({ status: StockTransferStatus.REJECTED, version: 2 }),
        );

      await service.reject(transferId, {
        expectedVersion: 1,
        reason: '  Falsches Teil ',
      });

      expect(tx.stockTransfer.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ reject_reason: 'Falsches Teil' }),
        }),
      );
    });
  });

  describe('cancel', () => {
    it('AUT-2687: a past neededBy never blocks cancelling', async () => {
      const pastNeededBy = new Date('2020-01-01T00:00:00.000Z');
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(
          buildTransfer({
            status: StockTransferStatus.REQUESTED,
            needed_by: pastNeededBy,
          }),
        )
        .mockResolvedValueOnce(
          buildTransfer({
            status: StockTransferStatus.CANCELLED,
            version: 2,
            needed_by: pastNeededBy,
          }),
        );

      const result = await service.cancel(transferId, { expectedVersion: 1 });

      expect(result).toMatchObject({
        status: StockTransferStatus.CANCELLED,
        neededBy: '2020-01-01',
      });
    });

    it('the requester can cancel a REQUESTED transfer', async () => {
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(
          buildTransfer({ status: StockTransferStatus.REQUESTED }),
        )
        .mockResolvedValueOnce(
          buildTransfer({ status: StockTransferStatus.CANCELLED, version: 2 }),
        );

      const result = await service.cancel(transferId, { expectedVersion: 1 });
      expect(result.status).toBe(StockTransferStatus.CANCELLED);
    });

    it('a non-requester without from-admin rights is forbidden', async () => {
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(
          buildTransfer({
            status: StockTransferStatus.REQUESTED,
            requested_by_user_id: 'someone-else',
          }),
        )
        .mockResolvedValueOnce(
          buildTransfer({ status: StockTransferStatus.REQUESTED }),
        );

      await expect(
        service.cancel(transferId, { expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('a SHIPPED transfer cannot be cancelled (ruling 29)', async () => {
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(
          buildTransfer({ status: StockTransferStatus.SHIPPED }),
        )
        .mockResolvedValueOnce(
          buildTransfer({ status: StockTransferStatus.SHIPPED }),
        );

      await expect(
        service.cancel(transferId, { expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('in-app notices (AUT-1682)', () => {
    beforeEach(() => {
      notificationOutbox.enqueueInTx.mockReset();
      notificationOutbox.enqueueInTx.mockResolvedValue({ blocked: false });
      prisma.siteMembership.findMany.mockResolvedValue([
        {
          site_id: fromSiteId,
          tenantMember: memberRow('OWNER'),
          user: { firebaseUid: 'firebase-1' },
        },
        {
          site_id: toSiteId,
          tenantMember: memberRow('OWNER'),
          user: { firebaseUid: 'firebase-2' },
        },
      ]);
    });

    function lastNotice() {
      expect(notificationOutbox.enqueueInTx).toHaveBeenCalledTimes(1);
      const [txArg, input] = notificationOutbox.enqueueInTx.mock.calls[0];
      expect(txArg).toBe(tx);
      return input;
    }

    it('a new request notifies the source site in the same transaction', async () => {
      tx.catalogItem.findMany.mockResolvedValue([{ id: itemId }]);
      tx.stockTransfer.create.mockResolvedValue(buildTransfer());

      await service.create({
        fromSiteId,
        toSiteId,
        lines: [{ catalogItemId: itemId, requestedQty: 5 }],
      });

      expect(lastNotice()).toEqual(
        expect.objectContaining({
          tenantId,
          eventType: 'STOCK_TRANSFER_REQUESTED',
          channel: 'IN_APP',
          recipientKey: `site:${fromSiteId}`,
        }),
      );
    });

    it('an approval notifies the requesting site', async () => {
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(
          buildTransfer({ status: StockTransferStatus.REQUESTED }),
        )
        .mockResolvedValueOnce(
          buildTransfer({ status: StockTransferStatus.APPROVED, version: 2 }),
        );

      await service.approve(transferId, { expectedVersion: 1 });

      expect(lastNotice()).toEqual(
        expect.objectContaining({
          eventType: 'STOCK_TRANSFER_APPROVED',
          recipientKey: `site:${toSiteId}`,
        }),
      );
    });

    it('a rejection notifies the requesting site with the reason', async () => {
      tx.stockTransfer.findFirst
        .mockResolvedValueOnce(
          buildTransfer({ status: StockTransferStatus.REQUESTED }),
        )
        .mockResolvedValueOnce(
          buildTransfer({
            status: StockTransferStatus.REJECTED,
            version: 2,
            reject_reason: 'Nicht auf Lager',
          }),
        );

      await service.reject(transferId, {
        expectedVersion: 1,
        reason: 'Nicht auf Lager',
      });

      const input = lastNotice();
      expect(input.eventType).toBe('STOCK_TRANSFER_REJECTED');
      expect(input.recipientKey).toBe(`site:${toSiteId}`);
      expect(input.payload.reason).toBe('Nicht auf Lager');
    });

    describe('cancel, difference and receipt (AUT-3555)', () => {
      const orderId = 'order-1';
      const orderSiteId = toSiteId;

      beforeEach(() => {
        pushNotifier.enqueueInTx.mockResolvedValue(['push-1']);
        // The lookup scoped to the destination site locks the job for reservation (AUT-3546); not under test here.
        tx.workshopOrder.findFirst.mockImplementation(
          (args: { where: { site_id?: string } }) =>
            Promise.resolve(
              args.where.site_id ? null : { id: orderId, site_id: orderSiteId },
            ),
        );
        tx.workshopOrder.findMany.mockResolvedValue([
          { id: orderId, order_number: 'WO-1', site_id: orderSiteId },
        ]);
        tx.storageLocation.findMany.mockResolvedValue([
          {
            id: destBinId,
            site_id: toSiteId,
            type: LocationType.bin,
            deletedAt: null,
          },
        ]);
        tx.stockTransfer.updateMany.mockResolvedValue({ count: 1 });
        tx.stockTransferLine.updateMany.mockResolvedValue({ count: 1 });
        tx.stockTransferLine.findMany.mockResolvedValue([
          buildLine({ shipped_qty: decimal('5') }),
        ]);
      });

      function loadsAs(
        status: StockTransferStatus,
        overrides: Record<string, unknown> = {},
      ) {
        const transfer = buildTransfer({
          status,
          lines: [
            buildLine({
              approved_qty: decimal('5'),
              shipped_qty: decimal('5'),
              source_location_id: sourceBinId,
              catalog_item: { sku: 'BRK-1', name: 'Brake pad' },
            }),
          ],
          ...overrides,
        });
        tx.stockTransfer.findFirst.mockResolvedValue(transfer);
      }

      it('a cancellation after approval notifies the source site by record and push', async () => {
        loadsAs(StockTransferStatus.APPROVED);

        await service.cancel(transferId, { expectedVersion: 1 });

        expect(lastNotice()).toEqual(
          expect.objectContaining({
            tenantId,
            eventType: 'STOCK_TRANSFER_CANCELLED',
            recipientKey: `site:${fromSiteId}`,
          }),
        );
        expect(pushNotifier.enqueueInTx).toHaveBeenCalledWith(
          tx,
          expect.objectContaining({
            tenantId,
            siteId: fromSiteId,
            eventType: 'STOCK_TRANSFER_CANCELLED',
          }),
        );
        expect(pushNotifier.wakeUp).toHaveBeenCalledWith(tenantId, ['push-1']);
      });

      it('a cancellation before approval stays silent', async () => {
        loadsAs(StockTransferStatus.REQUESTED);

        await service.cancel(transferId, { expectedVersion: 1 });

        expect(notificationOutbox.enqueueInTx).not.toHaveBeenCalled();
        expect(pushNotifier.enqueueInTx).not.toHaveBeenCalled();
      });

      it.each(['TRANSPORT_DAMAGE', 'NOT_ARRIVED', 'WRONG_DELIVERY'] as const)(
        'a %s difference tells the source site part, quantity and reason',
        async (reason) => {
          loadsAs(StockTransferStatus.SHIPPED);

          await service.returnTransfer(transferId, {
            expectedVersion: 1,
            idempotencyKey: 'aut3555-return',
            reason,
            lines: [{ id: 'line-1', returnQty: 2 }],
          });

          const input = lastNotice();
          expect(input.eventType).toBe('STOCK_TRANSFER_DISCREPANCY');
          expect(input.recipientKey).toBe(`site:${fromSiteId}`);
          expect(input.payload).toMatchObject({
            reason,
            lines: [{ sku: 'BRK-1', name: 'Brake pad', quantity: '2' }],
          });
          expect(
            jest.mocked(realtimeService.emitStockTransferUpdated).mock
              .calls[0][1].transfer.notice,
          ).toMatchObject({ kind: 'DISCREPANCY', reason });
        },
      );

      const receiveAll = {
        expectedVersion: 1,
        idempotencyKey: 'aut3555-receive',
        lines: [{ id: 'line-1', receiveQty: 5, destLocationId: destBinId }],
      };

      it('a receipt for a workshop order tells the advisors of the order site', async () => {
        loadsAs(StockTransferStatus.SHIPPED, { workshop_order_id: orderId });

        await service.receive(transferId, receiveAll);

        expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { tenant_id: tenantId, id: orderId },
          }),
        );
        expect(lastNotice()).toEqual(
          expect.objectContaining({
            eventType: 'STOCK_TRANSFER_RECEIVED',
            recipientKey: `site:${orderSiteId}`,
          }),
        );
        expect(pushNotifier.enqueueInTx).toHaveBeenCalledWith(
          tx,
          expect.objectContaining({
            siteId: orderSiteId,
            workshopOrderId: orderId,
          }),
        );
      });

      it('a receipt for an order of another site goes there, although the receiver has no access to it', async () => {
        prisma.siteMembership.findMany.mockResolvedValue([
          {
            site_id: toSiteId,
            tenantMember: memberRow('SALES'),
            user: { firebaseUid: 'firebase-1' },
          },
        ]);
        tx.workshopOrder.findFirst.mockImplementation(
          (args: { where: { site_id?: string } }) =>
            Promise.resolve(
              args.where.site_id
                ? null
                : { id: orderId, site_id: 'order-site' },
            ),
        );
        loadsAs(StockTransferStatus.SHIPPED, { workshop_order_id: orderId });

        await service.receive(transferId, receiveAll);

        // No site filter: the receiver's memberships do not decide who is told.
        expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith({
          where: { tenant_id: tenantId, id: orderId },
          select: { id: true, site_id: true },
        });
        expect(lastNotice().recipientKey).toBe('site:order-site');
        expect(pushNotifier.enqueueInTx).toHaveBeenCalledWith(
          tx,
          expect.objectContaining({
            siteId: 'order-site',
            workshopOrderId: orderId,
          }),
        );
        expect(
          jest.mocked(realtimeService.emitStockTransferUpdated).mock.calls[0][1]
            .transfer.notice,
        ).toMatchObject({ kind: 'RECEIVED', siteId: 'order-site' });
      });

      it('a receipt without a workshop order stays silent', async () => {
        loadsAs(StockTransferStatus.SHIPPED);

        await service.receive(transferId, receiveAll);

        expect(notificationOutbox.enqueueInTx).not.toHaveBeenCalled();
        expect(pushNotifier.enqueueInTx).not.toHaveBeenCalled();
      });
    });

    it('a failed state change writes no notice', async () => {
      tx.stockTransfer.findFirst.mockResolvedValue(
        buildTransfer({ status: StockTransferStatus.SHIPPED }),
      );

      await expect(
        service.reject(transferId, {
          expectedVersion: 1,
          reason: 'Kein Bedarf',
        }),
      ).rejects.toThrow();

      expect(notificationOutbox.enqueueInTx).not.toHaveBeenCalled();
    });
  });

  describe('recipients of the live notice (AUT-1682)', () => {
    it('resolves only active members of the two transfer sites in the tenant, one entry per user', async () => {
      const members = [
        { site_id: fromSiteId, firebaseUid: 'uid-from-only' },
        { site_id: toSiteId, firebaseUid: 'uid-to-only' },
        { site_id: fromSiteId, firebaseUid: 'uid-both' },
        { site_id: toSiteId, firebaseUid: 'uid-both' },
        { site_id: fromSiteId, firebaseUid: null },
      ].map((member) => ({
        site_id: member.site_id,
        tenantMember: memberRow('OWNER'),
        user: { firebaseUid: member.firebaseUid },
      }));
      prisma.siteMembership.findMany.mockResolvedValue(members);
      tx.catalogItem.findMany.mockResolvedValue([{ id: itemId }]);
      tx.stockTransfer.create.mockResolvedValue(buildTransfer());

      await service.create({
        fromSiteId,
        toSiteId,
        lines: [{ catalogItemId: itemId, requestedQty: 5 }],
      });

      const recipientQuery = prisma.siteMembership.findMany.mock.calls
        .map(([args]) => args)
        .find((args) => args.where.site_id !== undefined);
      expect(recipientQuery.where).toEqual(
        expect.objectContaining({
          tenant_id: tenantId,
          is_active: true,
          site_id: { in: [fromSiteId, toSiteId] },
          tenantMember: { is_active: true },
        }),
      );
      const [, payload] = jest.mocked(realtimeService.emitStockTransferUpdated)
        .mock.calls[0];
      expect(
        payload.recipients.map((r: { firebaseUid: string }) => r.firebaseUid),
      ).toEqual(['uid-from-only', 'uid-to-only', 'uid-both']);
    });
  });

  describe('countOpenSteps (AUT-1682)', () => {
    function membershipWithRole(role: string, siteId = fromSiteId) {
      prisma.siteMembership.findMany.mockResolvedValue([
        {
          site_id: siteId,
          tenantMember: memberRow(role as LegacyRole),
          user: {},
        },
      ]);
    }

    const inboundLine = (
      shipped: number,
      received: number,
      returned: number,
      returning: number,
      missing = 0,
    ) => ({
      shipped_qty: new Prisma.Decimal(shipped),
      received_qty: new Prisma.Decimal(received),
      returned_qty: new Prisma.Decimal(returned),
      returning_qty: new Prisma.Decimal(returning),
      missing_qty: new Prisma.Decimal(missing),
      lost_qty: new Prisma.Decimal(0),
    });

    it('counts approve and ship steps at the source and receive steps at the destination for an admin', async () => {
      membershipWithRole('OWNER');
      prisma.stockTransfer.count.mockResolvedValue(3);
      prisma.stockTransfer.findMany.mockResolvedValue([
        { lines: [inboundLine(4, 1, 0, 0)] },
        { lines: [inboundLine(4, 4, 0, 0), inboundLine(2, 0, 0, 0)] },
        // Nothing left to receive: all received or on the way back.
        { lines: [inboundLine(4, 2, 0, 2)] },
        // AUT-3542: the rest is under clarification.
        { lines: [inboundLine(4, 2, 0, 0, 2)] },
      ]);

      await expect(service.countOpenSteps(fromSiteId)).resolves.toEqual({
        count: 5,
      });

      expect(prisma.stockTransfer.count).toHaveBeenCalledWith({
        where: {
          tenant_id: tenantId,
          OR: [
            {
              from_site_id: fromSiteId,
              status: { in: ['REQUESTED', 'APPROVED'] },
            },
            {
              from_site_id: fromSiteId,
              status: 'SHIPPED',
              lines: {
                some: {
                  OR: [
                    { returning_qty: { gt: 0 } },
                    { missing_qty: { gt: 0 } },
                  ],
                },
              },
            },
          ],
        },
      });
      expect(prisma.stockTransfer.findMany.mock.calls[0][0].where).toEqual({
        tenant_id: tenantId,
        to_site_id: fromSiteId,
        status: 'SHIPPED',
      });
    });

    it('leaves out requests a non-admin cannot decide', async () => {
      membershipWithRole('SALES');
      prisma.stockTransfer.count.mockResolvedValue(0);
      prisma.stockTransfer.findMany.mockResolvedValue([]);

      await service.countOpenSteps(fromSiteId);

      const where = prisma.stockTransfer.count.mock.calls[0][0].where;
      expect(where.OR[0].status).toEqual({ in: ['APPROVED'] });
    });

    it.each(['OWNER', 'SALES'])(
      'is 403 for a %s without membership on the site',
      async (role) => {
        membershipWithRole(role, fromSiteId);

        await expect(service.countOpenSteps(thirdSiteId)).rejects.toThrow(
          ForbiddenException,
        );
        expect(prisma.stockTransfer.count).not.toHaveBeenCalled();
        expect(prisma.stockTransfer.findMany).not.toHaveBeenCalled();
      },
    );
  });

  describe('serializer + hashing', () => {
    it('hashCommandRequest is order-insensitive', () => {
      const a = hashCommandRequest({
        expectedVersion: 1,
        lines: [
          { id: 'a', qty: 1 },
          { id: 'b', qty: 2 },
        ],
      });
      const b = hashCommandRequest({
        lines: [
          { id: 'b', qty: 2 },
          { id: 'a', qty: 1 },
        ],
        expectedVersion: 1,
      });
      expect(a).toBe(b);
    });

    it('redactStoredCommandResponse nulls source bins for dest-only callers', () => {
      const stored = serializeStockTransfer(
        buildTransfer({
          lines: [
            buildLine({
              source_location_id: sourceBinId,
              source_location: { code: 'A-1', name: 'Regal 1' },
              dest_location_id: destBinId,
              dest_location: { code: 'B-1', name: 'Regal 2' },
            }),
          ],
        }),
        { includeSourceBin: true },
      );
      expect(stored.lines[0].fromBinCode).toBe('A-1');
      expect(stored.lines[0].toBinCode).toBe('B-1');

      const redacted = redactStoredCommandResponse(stored, false);

      expect(redacted.lines[0].sourceLocationId).toBeNull();
      expect(redacted.lines[0].fromBinCode).toBeNull();
      expect(redacted.lines[0].fromBinName).toBeNull();
      expect(redacted.lines[0].toBinCode).toBe('B-1');
    });

    it('serializeStockTransfer nulls the source bin without from-site access', () => {
      const transfer = buildTransfer({
        lines: [
          buildLine({
            source_location_id: sourceBinId,
            source_location: { code: 'A-1', name: 'Regal 1' },
          }),
        ],
      });

      const result = serializeStockTransfer(transfer, {
        includeSourceBin: false,
      });

      expect(result.lines[0].sourceLocationId).toBeNull();
      expect(result.lines[0].fromBinCode).toBeNull();
      expect(result.fromSiteName).toBe('Wien');
    });

    it.each([
      {
        name: 'shows code and name for a visible source bin',
        includeSourceBin: true,
        line: {
          source_location_id: sourceBinId,
          source_location: { code: 'A-1', name: 'Regal 1' },
        },
        expected: {
          sourceLocationId: sourceBinId,
          fromBinCode: 'A-1',
          fromBinName: 'Regal 1',
        },
      },
      {
        name: 'hides source bin id, code and name without from-site access',
        includeSourceBin: false,
        line: {
          source_location_id: sourceBinId,
          source_location: { code: 'A-1', name: 'Regal 1' },
        },
        expected: {
          sourceLocationId: null,
          fromBinCode: null,
          fromBinName: null,
        },
      },
      {
        name: 'keeps the destination bin visible for both callers',
        includeSourceBin: false,
        line: {
          dest_location_id: destBinId,
          dest_location: { code: 'B-1', name: 'Regal 2' },
        },
        expected: {
          destLocationId: destBinId,
          toBinCode: 'B-1',
          toBinName: 'Regal 2',
        },
      },
      {
        name: 'nulls code and name when the bin row is missing',
        includeSourceBin: true,
        line: { source_location_id: sourceBinId, dest_location_id: destBinId },
        expected: {
          sourceLocationId: sourceBinId,
          fromBinCode: null,
          fromBinName: null,
          destLocationId: destBinId,
          toBinCode: null,
          toBinName: null,
        },
      },
      {
        name: 'nulls both sides when a line has no bin',
        includeSourceBin: true,
        line: {},
        expected: {
          sourceLocationId: null,
          fromBinCode: null,
          fromBinName: null,
          destLocationId: null,
          toBinCode: null,
          toBinName: null,
        },
      },
    ])(
      'serializeStockTransfer bins: $name',
      ({ includeSourceBin, line, expected }) => {
        const result = serializeStockTransfer(
          buildTransfer({ lines: [buildLine(line)] }),
          { includeSourceBin },
        );

        expect(result.lines[0]).toMatchObject(expected);
      },
    );
  });

  describe('attachLineBins (AUT-909)', () => {
    const binRows = [
      { id: sourceBinId, code: 'A-1', name: 'Regal 1' },
      { id: destBinId, code: 'B-1', name: 'Regal 2' },
    ];

    function fakeClient(rows: unknown[] = binRows) {
      const findMany = jest.fn().mockResolvedValue(rows);
      const client = {
        storageLocation: { findMany },
      } as unknown as Prisma.TransactionClient;
      return { client, findMany };
    }

    it('resolves all line bins of several transfers in one tenant-filtered query', async () => {
      const first: LineBinsHost = buildTransfer({
        lines: [
          buildLine({ source_location_id: sourceBinId }),
          buildLine({
            id: 'line-2',
            source_location_id: sourceBinId,
            dest_location_id: destBinId,
          }),
        ],
      });
      const second: LineBinsHost = buildTransfer({
        id: 'transfer-2',
        lines: [buildLine({ dest_location_id: destBinId })],
      });
      const { client, findMany } = fakeClient();

      await attachLineBins(client, tenantId, [first, second]);

      expect(findMany).toHaveBeenCalledTimes(1);
      expect(findMany).toHaveBeenCalledWith({
        where: { tenant_id: tenantId, id: { in: [sourceBinId, destBinId] } },
        select: { id: true, code: true, name: true },
      });
      expect(first.lines[0].source_location).toEqual(binRows[0]);
      expect(first.lines[1].dest_location).toEqual(binRows[1]);
      expect(second.lines[0].dest_location).toEqual(binRows[1]);
    });

    it('nulls a side whose bin row no longer exists', async () => {
      const transfer: LineBinsHost = buildTransfer({
        lines: [buildLine({ source_location_id: sourceBinId })],
      });
      const { client } = fakeClient([]);

      await attachLineBins(client, tenantId, [transfer]);

      expect(transfer.lines[0].source_location).toBeNull();
    });

    it('does not query when no line references a bin', async () => {
      const transfer = buildTransfer();
      const { client, findMany } = fakeClient();

      await attachLineBins(client, tenantId, [transfer]);

      expect(findMany).not.toHaveBeenCalled();
    });
  });
});

describe.each([
  [
    'approve',
    ApproveStockTransferDto,
    [{ id: validationLineId }, { id: validationLineId }],
  ],
  [
    'ship',
    ShipStockTransferDto,
    [{ id: validationLineId }, { id: validationLineId }],
  ],
  [
    'receive',
    ReceiveStockTransferDto,
    [
      {
        id: validationLineId,
        receiveQty: 1,
        destLocationId: validationLocationId,
      },
      {
        id: validationLineId,
        receiveQty: 1,
        destLocationId: validationLocationId,
      },
    ],
  ],
  [
    'return',
    ReturnStockTransferDto,
    [
      { id: validationLineId, returnQty: 1 },
      { id: validationLineId, returnQty: 1 },
    ],
  ],
])('%s command DTO', (_command, DtoClass, lines) => {
  it('rejects duplicate line ids at the validation boundary', async () => {
    const dto = plainToInstance(DtoClass, {
      expectedVersion: 1,
      idempotencyKey: 'validation-key',
      lines,
    });

    const errors = await validate(dto);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          property: 'lines',
          constraints: expect.objectContaining({
            arrayUnique: expect.any(String),
          }),
        }),
      ]),
    );
  });
});

describe('return command DTO reason (AUT-1677)', () => {
  const base = {
    expectedVersion: 1,
    idempotencyKey: 'reason-key',
    lines: [{ id: validationLineId, returnQty: 1 }],
  };

  it('rejects a return without a reason', async () => {
    const errors = await validate(
      plainToInstance(ReturnStockTransferDto, base),
    );
    expect(errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ property: 'reason' })]),
    );
  });

  it('rejects an unknown reason and accepts a known one', async () => {
    const bad = await validate(
      plainToInstance(ReturnStockTransferDto, { ...base, reason: 'OTHER' }),
    );
    expect(bad.map((e) => e.property)).toContain('reason');
    const ok = await validate(
      plainToInstance(ReturnStockTransferDto, {
        ...base,
        reason: 'WRONG_DELIVERY',
      }),
    );
    expect(ok).toHaveLength(0);
  });
});

describe('TRANSFER_INCLUDE (AUT-1020)', () => {
  it('orders transfer lines with an id tie-breaker when createdAt timestamps tie', async () => {
    const { TRANSFER_INCLUDE } = await import('./stock-transfer-include.js');

    expect(TRANSFER_INCLUDE.lines.orderBy).toEqual([
      { createdAt: 'asc' },
      { id: 'asc' },
    ]);
  });
});
