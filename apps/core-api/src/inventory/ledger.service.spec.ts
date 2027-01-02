import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { TransactionType, LocationType, Prisma } from '@prisma/client';
import { LedgerService, RecordTransactionParams } from './ledger.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { InventoryValuationService } from './inventory-valuation.service.js';

describe('LedgerService', () => {
  let service: LedgerService;
  let mockPrisma: any;
  let mockTenantContext: {
    getTenantId: Mock;
    getAuthenticatedUser: Mock;
  };
  let mockSiteContext: {
    getSiteId: Mock;
    listAuthorizedSiteIds: Mock;
  };
  let mockValuationService: { prepareAndLockBatch: Mock };

  const TENANT_ID = 'tenant-uuid-123';
  const ITEM_ID = 'item-uuid-1';
  const LOCATION_ID = 'loc-bin-1';
  const SITE_ID = 'site-vienna';
  const FIREBASE_UID = 'firebase-uid-1';
  const USER_ID = 'user-uuid-1';

  beforeEach(async () => {
    mockPrisma = {
      $transaction: vi.fn((cb: (tx: any) => any) => cb(mockPrisma)),
      user: {
        findFirst: vi.fn().mockResolvedValue({ id: USER_ID }),
      },
      storageLocation: {
        findMany: vi.fn(),
      },
      purchaseOrder: { findMany: vi.fn().mockResolvedValue([]) },
      inventoryCount: { findMany: vi.fn().mockResolvedValue([]) },
      invoice: { findMany: vi.fn().mockResolvedValue([]) },
      creditNote: { findMany: vi.fn().mockResolvedValue([]) },
      salesDelivery: { findMany: vi.fn().mockResolvedValue([]) },
      catalogItem: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: 'item-uuid-1', unit: 'pcs' }]),
      },
      inventoryTransaction: {
        createMany: vi.fn(),
        createManyAndReturn: vi.fn((_, ..._rest) => Promise.resolve([])),
        findMany: vi.fn(),
        aggregate: vi.fn().mockResolvedValue({ _sum: { quantity: null } }),
      },
      inventoryStock: {
        findMany: vi.fn(),
        findFirst: vi.fn(),
        createMany: vi.fn(),
        updateMany: vi.fn(),
      },
    };
    mockPrisma.inventoryTransaction.createManyAndReturn.mockImplementation(
      ({ data }: { data: unknown[] }) =>
        Promise.resolve(
          data.map((_, index) => ({
            id: `tx-${index + 1}`,
            seq: BigInt(index + 1),
          })),
        ),
    );

    mockTenantContext = {
      getTenantId: vi.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: vi.fn().mockReturnValue({ userId: FIREBASE_UID }),
    };
    mockSiteContext = {
      getSiteId: vi.fn().mockResolvedValue(SITE_ID),
      listAuthorizedSiteIds: vi.fn().mockResolvedValue([SITE_ID]),
    };
    mockValuationService = {
      prepareAndLockBatch: vi.fn(
        async (
          _tx: unknown,
          _tenantId: string,
          bookings: Array<{
            costBasis?: number | string | Prisma.Decimal | null;
          }>,
        ) => ({
          stampedCostBasisByIndex: bookings.map((b) =>
            b.costBasis !== undefined && b.costBasis !== null
              ? new Prisma.Decimal(b.costBasis.toString())
              : null,
          ),
          commit: vi.fn().mockResolvedValue(undefined),
        }),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LedgerService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: TenantContextService, useValue: mockTenantContext },
        { provide: SiteContextService, useValue: mockSiteContext },
        {
          provide: InventoryValuationService,
          useValue: mockValuationService,
        },
      ],
    }).compile();

    service = module.get<LedgerService>(LedgerService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('recordTransactions', () => {
    it('should return early when params array is empty', async () => {
      await service.recordTransactions([]);

      expect(mockTenantContext.getTenantId).not.toHaveBeenCalled();
      expect(mockPrisma.storageLocation.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.inventoryTransaction.createMany).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException if location is not found', async () => {
      mockPrisma.storageLocation.findMany.mockResolvedValue([]);

      const params: RecordTransactionParams[] = [
        {
          itemId: ITEM_ID,
          locationId: LOCATION_ID,
          quantity: 5,
          type: TransactionType.PURCHASE_RECEIPT,
        },
      ];

      await expect(service.recordTransactions(params)).rejects.toThrow(
        new BadRequestException(`Location ${LOCATION_ID} not found`),
      );
      expect(mockPrisma.storageLocation.findMany).toHaveBeenCalledWith({
        where: {
          tenant_id: TENANT_ID,
          id: { in: [LOCATION_ID] },
          site_id: { in: ['site-vienna'] },
        },
      });
    });

    it('validates locations across authorized sites, not only the active site', async () => {
      mockSiteContext.listAuthorizedSiteIds.mockResolvedValue([
        'site-vienna',
        'site-munich',
      ]);
      mockPrisma.storageLocation.findMany.mockResolvedValue([]);

      await expect(
        service.recordTransactions([
          {
            itemId: ITEM_ID,
            locationId: LOCATION_ID,
            quantity: 5,
            type: TransactionType.TRANSFER_IN,
          },
        ]),
      ).rejects.toThrow(`Location ${LOCATION_ID} not found`);

      expect(mockPrisma.storageLocation.findMany).toHaveBeenCalledWith({
        where: {
          tenant_id: TENANT_ID,
          id: { in: [LOCATION_ID] },
          site_id: { in: ['site-vienna', 'site-munich'] },
        },
      });
    });

    describe('inactive or deleted locations (AUT-2555)', () => {
      const bookAt = (
        location: Record<string, unknown>,
        quantity: number,
        type: TransactionType,
      ) => {
        mockPrisma.storageLocation.findMany.mockResolvedValue([
          {
            id: LOCATION_ID,
            site_id: SITE_ID,
            type: LocationType.bin,
            name: 'Bin 1',
            ...location,
          },
        ]);
        return service.recordTransactions([
          { itemId: ITEM_ID, locationId: LOCATION_ID, quantity, type },
        ]);
      };

      it.each([
        ['deactivated', { is_active: false, deletedAt: null }],
        ['deleted', { is_active: true, deletedAt: new Date() }],
      ])(
        'answers 409 LOCATION_INACTIVE when booking in to a %s bin',
        async (_name, state) => {
          for (const type of [
            TransactionType.PURCHASE_RECEIPT,
            TransactionType.TRANSFER_IN,
            TransactionType.ADJUSTMENT,
          ]) {
            await expect(bookAt(state, 5, type)).rejects.toMatchObject({
              status: 409,
              response: { code: 'LOCATION_INACTIVE' },
            });
          }
          expect(
            mockPrisma.inventoryTransaction.createMany,
          ).not.toHaveBeenCalled();
        },
      );
    });

    it('should throw BadRequestException if location type cannot store stock', async () => {
      mockPrisma.storageLocation.findMany.mockResolvedValue([
        {
          id: LOCATION_ID,
          type: LocationType.aisle,
          name: 'Aisle 1',
        },
      ]);

      const params: RecordTransactionParams[] = [
        {
          itemId: ITEM_ID,
          locationId: LOCATION_ID,
          quantity: 5,
          type: TransactionType.PURCHASE_RECEIPT,
        },
      ];

      const error = await service
        .recordTransactions(params)
        .catch((e: unknown) => e);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'STOCK_LOCATION_NOT_STOCKABLE',
      });
    });

    it('should accept bin and staging_tote locations', async () => {
      mockPrisma.storageLocation.findMany.mockResolvedValue([
        {
          id: 'loc-bin',
          site_id: SITE_ID,
          type: LocationType.bin,
          name: 'Bin 1',
        },
        {
          id: 'loc-tote',
          site_id: SITE_ID,
          type: LocationType.staging_tote,
          name: 'Tote 1',
        },
      ]);
      mockPrisma.inventoryStock.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 'stock-1',
            catalog_item_id: ITEM_ID,
            location_id: 'loc-bin',
            quantity_on_hand: 5,
          },
          {
            id: 'stock-2',
            catalog_item_id: ITEM_ID,
            location_id: 'loc-tote',
            quantity_on_hand: 3,
          },
        ]);

      const params: RecordTransactionParams[] = [
        {
          itemId: ITEM_ID,
          locationId: 'loc-bin',
          quantity: 5,
          type: TransactionType.PURCHASE_RECEIPT,
        },
        {
          itemId: ITEM_ID,
          locationId: 'loc-tote',
          quantity: 3,
          type: TransactionType.TRANSFER_IN,
        },
      ];

      await expect(service.recordTransactions(params)).resolves.not.toThrow();
      expect(
        mockPrisma.inventoryTransaction.createManyAndReturn,
      ).toHaveBeenCalledWith({
        select: { id: true, seq: true },
        data: [
          expect.objectContaining({
            tenant_id: TENANT_ID,
            site_id: SITE_ID,
            item_id: ITEM_ID,
            location_id: 'loc-bin',
            type: TransactionType.PURCHASE_RECEIPT,
          }),
          expect.objectContaining({
            tenant_id: TENANT_ID,
            site_id: SITE_ID,
            item_id: ITEM_ID,
            location_id: 'loc-tote',
            type: TransactionType.TRANSFER_IN,
          }),
        ],
      });
    });

    it('AUT-3154: inserts more than 1,500 rows in chunks and keeps ids and seqs in input order', async () => {
      mockPrisma.storageLocation.findMany.mockResolvedValue([
        {
          id: LOCATION_ID,
          site_id: SITE_ID,
          type: LocationType.bin,
          name: 'Bin 1',
        },
      ]);
      mockPrisma.inventoryStock.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 'stock-new-1',
            tenant_id: TENANT_ID,
            catalog_item_id: ITEM_ID,
            location_id: LOCATION_ID,
            quantity_on_hand: 3_500,
            quantity_reserved: 0,
          },
        ]);
      let nextSeq = 0;
      const chunkSizes: number[] = [];
      mockPrisma.inventoryTransaction.createManyAndReturn.mockImplementation(
        ({ data }: { data: unknown[] }) => {
          chunkSizes.push(data.length);
          return Promise.resolve(
            data.map(() => {
              nextSeq += 1;
              return { id: `tx-${nextSeq}`, seq: BigInt(nextSeq) };
            }),
          );
        },
      );
      const commit = vi.fn().mockResolvedValue(undefined);
      mockValuationService.prepareAndLockBatch.mockResolvedValue({
        stampedCostBasisByIndex: [],
        commit,
      });

      const ids = await service.recordTransactions(
        Array.from({ length: 3_500 }, () => ({
          itemId: ITEM_ID,
          locationId: LOCATION_ID,
          quantity: 1,
          type: TransactionType.PURCHASE_RECEIPT,
        })),
      );

      expect(chunkSizes).toEqual([1_500, 1_500, 500]);
      expect(ids).toEqual(
        Array.from({ length: 3_500 }, (_, index) => `tx-${index + 1}`),
      );
      const [maxSeqByIndex] = commit.mock.calls[0] as [Map<number, bigint>];
      expect(maxSeqByIndex.size).toBe(3_500);
      expect(maxSeqByIndex.get(1_500)).toBe(1_501n);
      expect(maxSeqByIndex.get(3_499)).toBe(3_500n);
    });

    it('should create new stock record when existing stock does not exist', async () => {
      mockPrisma.storageLocation.findMany.mockResolvedValue([
        {
          id: LOCATION_ID,
          site_id: SITE_ID,
          type: LocationType.bin,
          name: 'Bin 1',
        },
      ]);
      mockPrisma.inventoryStock.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 'stock-new-1',
            tenant_id: TENANT_ID,
            catalog_item_id: ITEM_ID,
            location_id: LOCATION_ID,
            quantity_on_hand: 10,
            quantity_reserved: 0,
          },
        ]);

      const params: RecordTransactionParams[] = [
        {
          itemId: ITEM_ID,
          locationId: LOCATION_ID,
          quantity: 10,
          type: TransactionType.PURCHASE_RECEIPT,
          costBasis: 15.5,
          referenceId: 'po-ref-1',
          partsReservationId: 'reservation-1',
        },
      ];

      await service.recordTransactions(params);

      expect(
        mockPrisma.inventoryTransaction.createManyAndReturn,
      ).toHaveBeenCalledWith({
        select: { id: true, seq: true },
        data: [
          {
            tenant_id: TENANT_ID,
            site_id: SITE_ID,
            item_id: ITEM_ID,
            location_id: LOCATION_ID,
            quantity: new Prisma.Decimal('10'),
            type: TransactionType.PURCHASE_RECEIPT,
            reference_id: 'po-ref-1',
            cost_basis: new Prisma.Decimal('15.5'),
            created_by_user_id: USER_ID,
            parts_reservation_id: 'reservation-1',
          },
        ],
      });
      expect(mockPrisma.inventoryStock.createMany).toHaveBeenCalledWith({
        data: [
          {
            tenant_id: TENANT_ID,
            site_id: SITE_ID,
            catalog_item_id: ITEM_ID,
            location_id: LOCATION_ID,
            quantity_on_hand: new Prisma.Decimal('10'),
            quantity_reserved: new Prisma.Decimal(0),
          },
        ],
      });
    });

    it('persists nullable cost basis and reservation metadata', async () => {
      mockPrisma.storageLocation.findMany.mockResolvedValue([
        {
          id: LOCATION_ID,
          site_id: SITE_ID,
          type: LocationType.bin,
          name: 'Bin 1',
        },
      ]);
      mockPrisma.inventoryStock.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 'stock-null-cost',
            catalog_item_id: ITEM_ID,
            location_id: LOCATION_ID,
            quantity_on_hand: 1,
          },
        ]);

      await service.recordTransactions([
        {
          itemId: ITEM_ID,
          locationId: LOCATION_ID,
          quantity: 1,
          type: TransactionType.TRANSFER_IN,
          costBasis: null,
          partsReservationId: 'reservation-null-cost',
        },
      ]);

      expect(
        mockPrisma.inventoryTransaction.createManyAndReturn,
      ).toHaveBeenCalledWith({
        select: { id: true, seq: true },
        data: [
          expect.objectContaining({
            parts_reservation_id: 'reservation-null-cost',
            cost_basis: null,
          }),
        ],
      });
    });

    it('should aggregate duplicate item/location pairs before applying stock updates', async () => {
      mockPrisma.storageLocation.findMany.mockResolvedValue([
        {
          id: LOCATION_ID,
          site_id: SITE_ID,
          type: LocationType.bin,
          name: 'Bin 1',
        },
      ]);
      mockPrisma.inventoryStock.findMany
        .mockResolvedValueOnce([
          {
            id: 'stock-existing-1',
            catalog_item_id: ITEM_ID,
            location_id: LOCATION_ID,
            quantity_on_hand: 20,
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'stock-existing-1',
            catalog_item_id: ITEM_ID,
            location_id: LOCATION_ID,
            quantity_on_hand: 35,
          },
        ]);
      mockPrisma.inventoryStock.updateMany.mockResolvedValue({ count: 1 });

      const params: RecordTransactionParams[] = [
        {
          itemId: ITEM_ID,
          locationId: LOCATION_ID,
          quantity: 10,
          type: TransactionType.PURCHASE_RECEIPT,
        },
        {
          itemId: ITEM_ID,
          locationId: LOCATION_ID,
          quantity: 5,
          type: TransactionType.PURCHASE_RECEIPT,
        },
      ];

      await service.recordTransactions(params);

      // Inventory transactions are both logged individually
      expect(
        mockPrisma.inventoryTransaction.createManyAndReturn,
      ).toHaveBeenCalledWith({
        select: { id: true, seq: true },
        data: expect.arrayContaining([
          expect.objectContaining({ quantity: new Prisma.Decimal('10') }),
          expect.objectContaining({ quantity: new Prisma.Decimal('5') }),
        ]),
      });

      // Stock is updated once with aggregated delta = 15
      expect(mockPrisma.inventoryStock.updateMany).toHaveBeenCalledTimes(1);
      expect(mockPrisma.inventoryStock.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['stock-existing-1'] }, tenant_id: TENANT_ID },
        data: {
          quantity_on_hand: {
            increment: new Prisma.Decimal('15'),
          },
        },
      });
    });

    it('should throw BadRequestException if updateMany matches 0 records', async () => {
      mockPrisma.storageLocation.findMany.mockResolvedValue([
        {
          id: LOCATION_ID,
          site_id: SITE_ID,
          type: LocationType.bin,
          name: 'Bin 1',
        },
      ]);
      mockPrisma.inventoryStock.findMany.mockResolvedValue([
        {
          id: 'stock-stale-1',
          catalog_item_id: ITEM_ID,
          location_id: LOCATION_ID,
          quantity_on_hand: 5,
        },
      ]);
      mockPrisma.inventoryStock.updateMany.mockResolvedValue({ count: 0 });

      const params: RecordTransactionParams[] = [
        {
          itemId: ITEM_ID,
          locationId: LOCATION_ID,
          quantity: 2,
          type: TransactionType.PURCHASE_RECEIPT,
        },
      ];

      await expect(service.recordTransactions(params)).rejects.toThrow(
        new BadRequestException(
          `Inventory stock stock-stale-1 not found for current tenant`,
        ),
      );
    });

    it('should throw BadRequestException if refreshed stock record cannot be found', async () => {
      mockPrisma.storageLocation.findMany.mockResolvedValue([
        {
          id: LOCATION_ID,
          site_id: SITE_ID,
          type: LocationType.bin,
          name: 'Bin 1',
        },
      ]);
      mockPrisma.inventoryStock.findMany
        .mockResolvedValueOnce([
          {
            id: 'stock-1',
            catalog_item_id: ITEM_ID,
            location_id: LOCATION_ID,
            quantity_on_hand: 5,
          },
        ])
        .mockResolvedValueOnce([]);
      mockPrisma.inventoryStock.updateMany.mockResolvedValue({ count: 1 });

      const params: RecordTransactionParams[] = [
        {
          itemId: ITEM_ID,
          locationId: LOCATION_ID,
          quantity: 2,
          type: TransactionType.PURCHASE_RECEIPT,
        },
      ];

      await expect(service.recordTransactions(params)).rejects.toThrow(
        new BadRequestException(
          `Inventory stock stock-1 not found after update`,
        ),
      );
    });

    it('should throw BadRequestException when transaction results in negative stock', async () => {
      mockPrisma.storageLocation.findMany.mockResolvedValue([
        {
          id: LOCATION_ID,
          site_id: SITE_ID,
          type: LocationType.bin,
          name: 'Bin 1',
        },
      ]);
      mockPrisma.inventoryStock.findMany
        .mockResolvedValueOnce([
          {
            id: 'stock-1',
            catalog_item_id: ITEM_ID,
            location_id: LOCATION_ID,
            quantity_on_hand: 2,
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'stock-1',
            catalog_item_id: ITEM_ID,
            location_id: LOCATION_ID,
            quantity_on_hand: -3,
          },
        ]);
      mockPrisma.inventoryStock.updateMany.mockResolvedValue({ count: 1 });

      const params: RecordTransactionParams[] = [
        {
          itemId: ITEM_ID,
          locationId: LOCATION_ID,
          quantity: -5,
          type: TransactionType.SALE_ISSUE,
        },
      ];

      await expect(service.recordTransactions(params)).rejects.toThrow(
        new BadRequestException(
          `Insufficient Stock: Transaction would result in negative stock (-3) for item ${ITEM_ID} at location ${LOCATION_ID}`,
        ),
      );
    });

    it('should use provided transaction client when passed', async () => {
      const mockTx: any = {
        user: { findFirst: vi.fn().mockResolvedValue({ id: USER_ID }) },
        storageLocation: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: LOCATION_ID,
              site_id: SITE_ID,
              type: LocationType.bin,
              name: 'Bin 1',
            },
          ]),
        },
        inventoryTransaction: {
          createManyAndReturn: vi
            .fn()
            .mockResolvedValue([{ seq: BigInt(1) }]),
        },
        inventoryStock: {
          findMany: vi
            .fn()
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([
              {
                id: 'stock-tx-1',
                catalog_item_id: ITEM_ID,
                location_id: LOCATION_ID,
                quantity_on_hand: 5,
              },
            ]),
          createMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        catalogItem: {
          findMany: vi.fn().mockResolvedValue([{ id: ITEM_ID, unit: 'pcs' }]),
        },
      };

      const params: RecordTransactionParams[] = [
        {
          itemId: ITEM_ID,
          locationId: LOCATION_ID,
          quantity: 5,
          type: TransactionType.PURCHASE_RECEIPT,
        },
      ];

      await service.recordTransactions(params, mockTx);

      expect(mockTx.storageLocation.findMany).toHaveBeenCalled();
      expect(
        mockTx.inventoryTransaction.createManyAndReturn,
      ).toHaveBeenCalled();
      expect(mockTx.inventoryStock.createMany).toHaveBeenCalled();
      expect(mockPrisma.storageLocation.findMany).not.toHaveBeenCalled();
    });
  });

  describe('created_by_user_id (ADR-0044 section 3)', () => {
    function arrangeLocation() {
      mockPrisma.storageLocation.findMany.mockResolvedValue([
        {
          id: LOCATION_ID,
          site_id: SITE_ID,
          type: LocationType.bin,
          name: 'Bin 1',
        },
      ]);
      mockPrisma.inventoryStock.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 'stock-1',
            catalog_item_id: ITEM_ID,
            location_id: LOCATION_ID,
            quantity_on_hand: 5,
          },
        ]);
      mockPrisma.inventoryStock.createMany.mockResolvedValue({ count: 1 });
    }

    const params: RecordTransactionParams = {
      itemId: ITEM_ID,
      locationId: LOCATION_ID,
      quantity: 5,
      type: TransactionType.PURCHASE_RECEIPT,
    };

    function persistedRow() {
      const call = mockPrisma.inventoryTransaction.createManyAndReturn.mock
        .calls[0][0] as { data: Array<{ created_by_user_id?: string | null }> };
      return call.data[0];
    }

    it('stamps the request principal when the caller passes no user', async () => {
      arrangeLocation();

      await service.recordTransactions([params]);

      expect(mockPrisma.user.findFirst).toHaveBeenCalledWith({
        where: { firebaseUid: FIREBASE_UID },
        select: { id: true },
      });
      expect(persistedRow().created_by_user_id).toBe(USER_ID);
    });

    it('returns the created row ids in the order of the params', async () => {
      arrangeLocation();

      await expect(
        service.recordTransactions([params, { ...params, quantity: 2 }]),
      ).resolves.toEqual(['tx-1', 'tx-2']);
      await expect(service.recordTransactions([])).resolves.toEqual([]);
    });

    it('keeps an explicit createdByUserId from the caller', async () => {
      arrangeLocation();

      await service.recordTransactions([
        { ...params, createdByUserId: 'user-explicit' },
      ]);

      expect(persistedRow().created_by_user_id).toBe('user-explicit');
    });

    it('skips the user lookup when every caller already sets createdByUserId', async () => {
      arrangeLocation();

      await service.recordTransactions([{ ...params, createdByUserId: null }]);

      expect(mockPrisma.user.findFirst).not.toHaveBeenCalled();
      expect(persistedRow().created_by_user_id).toBeNull();
    });

    it('stores null when there is no authenticated user', async () => {
      arrangeLocation();
      mockTenantContext.getAuthenticatedUser.mockReturnValue(undefined);

      await service.recordTransactions([params]);

      expect(mockPrisma.user.findFirst).not.toHaveBeenCalled();
      expect(persistedRow().created_by_user_id).toBeNull();
    });
  });

  describe('recordTransaction', () => {
    it('should delegate single parameter to recordTransactions', async () => {
      const spy = vi
        .spyOn(service, 'recordTransactions')
        .mockResolvedValue([]);

      const params: RecordTransactionParams = {
        itemId: ITEM_ID,
        locationId: LOCATION_ID,
        quantity: 1,
        type: TransactionType.PURCHASE_RECEIPT,
      };

      await service.recordTransaction(params);

      expect(spy).toHaveBeenCalledWith([params], undefined);
    });
  });

  describe('getTransactionHistoryPage', () => {
    const HISTORY_TENANT_ID = '11111111-1111-4111-8111-111111111111';
    const rowId = (index: number) =>
      `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
    const makeRow = (index: number) => ({
      id: rowId(index),
      seq: BigInt(100 - index),
      location_id: 'loc-1',
      created_by: null,
      quantity: new Prisma.Decimal('10'),
      type: TransactionType.PURCHASE_RECEIPT,
      reference_id: `ref-${index}`,
      movement_group_id: null,
      stock_transfer: null,
      parts_reservation: null,
      cost_basis: new Prisma.Decimal('12.5'),
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 100 - index)),
      item: { sku: 'SKU-1', name: 'Item 1', unit: 'l' },
      location: { name: 'Bin A1', code: 'A1' },
    });

    beforeEach(() => {
      mockTenantContext.getTenantId.mockResolvedValue(HISTORY_TENANT_ID);
    });

    it('limits in the database query with tenant and site scope and maps rows', async () => {
      mockPrisma.inventoryTransaction.findMany.mockResolvedValue([makeRow(0)]);

      const result = await service.getTransactionHistoryPage(ITEM_ID, {
        limit: 20,
      });

      expect(mockPrisma.inventoryTransaction.findMany).toHaveBeenCalledWith({
        where: {
          tenant_id: HISTORY_TENANT_ID,
          site_id: SITE_ID,
          item_id: ITEM_ID,
        },
        select: expect.objectContaining({
          id: true,
          seq: true,
          item: { select: { sku: true, name: true, unit: true } },
        }),
        orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }, { id: 'desc' }],
        take: 21,
      });
      expect(result.meta).toEqual({
        nextCursor: null,
        hasNextPage: false,
        limit: 20,
      });
      expect(result.data).toEqual([
        expect.objectContaining({
          id: rowId(0),
          extended_value: '125',
          reference: {
            kind: 'DELIVERY_NOTE',
            number: 'ref-0',
            document_id: null,
          },
        }),
      ]);
      expect(result.data[0]).not.toHaveProperty('reference_input');
    });

    it('links purchase-order postings by number to the order', async () => {
      mockPrisma.inventoryTransaction.findMany.mockResolvedValue([
        { ...makeRow(0), reference_id: 'PO-2026-0003' },
      ]);
      mockPrisma.purchaseOrder.findMany.mockResolvedValue([
        { id: 'po-1', order_number: 'PO-2026-0003' },
      ]);

      const result = await service.getTransactionHistoryPage(ITEM_ID, {
        limit: 20,
      });

      expect(result.data[0].reference).toEqual({
        kind: 'PURCHASE_ORDER',
        number: 'PO-2026-0003',
        document_id: 'po-1',
      });
    });

    it('links the stock booking of a handover to its sales order (AUT-4530)', async () => {
      mockPrisma.inventoryTransaction.findMany.mockResolvedValue([
        { ...makeRow(0), type: 'SALE_ISSUE', reference_id: 'LS-2026-000001' },
      ]);
      mockPrisma.salesDelivery.findMany.mockResolvedValue([
        { sales_order_id: 'so-1', delivery_number: 'LS-2026-000001' },
      ]);

      const result = await service.getTransactionHistoryPage(ITEM_ID, {
        limit: 20,
      });

      expect(mockPrisma.salesDelivery.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: HISTORY_TENANT_ID,
            site_id: SITE_ID,
            delivery_number: { in: ['LS-2026-000001'] },
          },
        }),
      );
      expect(result.data[0].reference).toEqual({
        kind: 'SALES_DELIVERY',
        number: 'LS-2026-000001',
        document_id: 'so-1',
      });
    });

    it('links a counter return to the delivery and raises the balance (AUT-4534)', async () => {
      const booking = (seq: number, quantity: string) => ({
        ...makeRow(0),
        id: `tx-${seq}`,
        seq: BigInt(seq),
        type: TransactionType.SALE_ISSUE,
        reference_id: 'LS-2026-000001',
        quantity: new Prisma.Decimal(quantity),
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, seq)),
      });
      const page = [booking(2, '1'), booking(1, '-4')];
      mockPrisma.inventoryTransaction.findMany.mockImplementation(
        (args: { take?: number }) =>
          Promise.resolve(args.take !== undefined ? page : [...page].reverse()),
      );
      mockPrisma.inventoryTransaction.aggregate.mockResolvedValue({
        _sum: { quantity: new Prisma.Decimal('10') },
      });
      mockPrisma.salesDelivery.findMany.mockResolvedValue([
        { sales_order_id: 'so-1', delivery_number: 'LS-2026-000001' },
      ]);

      const result = await service.getTransactionHistoryPage(ITEM_ID, {
        limit: 20,
      });

      expect(result.data[0].reference).toEqual({
        kind: 'SALES_DELIVERY',
        number: 'LS-2026-000001',
        document_id: 'so-1',
      });
      expect(result.data.map((r) => r.balance_after)).toEqual(['7', '6']);
    });

    it('returns author name and balance after each booking per location', async () => {
      const at = (sec: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, sec));
      const row = (
        id: string,
        seq: number,
        qty: string,
        loc: string,
        user: { firstName: string | null; lastName: string | null } | null,
      ) => ({
        ...makeRow(0),
        id,
        seq: BigInt(seq),
        quantity: new Prisma.Decimal(qty),
        location_id: loc,
        created_by: user,
        created_by_user_id: user ? 'u1' : null,
        createdAt: at(seq),
      });
      const page = [
        row('tx-3', 3, '-1', 'A', { firstName: 'Anna', lastName: 'Lager' }),
        row('tx-2', 2, '4', 'B', null),
        row('tx-1', 1, '10', 'A', { firstName: null, lastName: null }),
      ];
      mockPrisma.inventoryTransaction.findMany.mockImplementation(
        (args: { take?: number; where: { location_id?: string } }) =>
          Promise.resolve(
            args.take !== undefined
              ? page
              : page
                  .filter((r) => r.location_id === args.where.location_id)
                  .reverse(),
          ),
      );
      // 5 pieces were on hand at A before tx-1; nothing before at B.
      mockPrisma.inventoryTransaction.aggregate.mockImplementation(
        (args: { where: { location_id: string } }) =>
          Promise.resolve({
            _sum: {
              quantity:
                args.where.location_id === 'A' ? new Prisma.Decimal('5') : null,
            },
          }),
      );

      const result = await service.getTransactionHistoryPage(ITEM_ID, {
        limit: 20,
      });

      expect(result.data.map((r) => r.balance_after)).toEqual([
        '14',
        '4',
        '15',
      ]);
      expect(result.data.map((r) => r.created_by_name)).toEqual([
        'Anna Lager',
        null,
        null,
      ]);
      expect(result.data[0]).not.toHaveProperty('seq');
      expect(result.data[0]).not.toHaveProperty('location_id');
    });

    it('returns a next cursor when more rows exist and continues after the last row', async () => {
      const rows = Array.from({ length: 3 }, (_, i) => makeRow(i));
      mockPrisma.inventoryTransaction.findMany.mockResolvedValue(rows);

      const first = await service.getTransactionHistoryPage(ITEM_ID, {
        limit: 2,
      });

      expect(first.data.map((tx) => tx.id)).toEqual([rowId(0), rowId(1)]);
      expect(first.meta.hasNextPage).toBe(true);

      mockPrisma.inventoryTransaction.findMany.mockResolvedValue([rows[2]]);
      const second = await service.getTransactionHistoryPage(ITEM_ID, {
        limit: 2,
        cursor: first.meta.nextCursor!,
      });

      expect(second.meta).toEqual({
        nextCursor: null,
        hasNextPage: false,
        limit: 2,
      });
      const lastCall = mockPrisma.inventoryTransaction.findMany.mock.calls
        .map((call: unknown[]) => call[0] as { take?: number; where: unknown })
        .filter((args: { take?: number }) => args.take !== undefined)
        .at(-1)!;
      expect(JSON.stringify(lastCall.where)).toContain(
        rows[1].createdAt.toISOString(),
      );
      expect(lastCall.take).toBe(3);
    });

    it('rejects a malformed cursor with LIST_CURSOR_INVALID', async () => {
      await expect(
        service.getTransactionHistoryPage(ITEM_ID, {
          limit: 20,
          cursor: 'not-a-cursor',
        }),
      ).rejects.toMatchObject({
        response: { code: 'LIST_CURSOR_INVALID' },
      });
      expect(mockPrisma.inventoryTransaction.findMany).not.toHaveBeenCalled();
    });

    it('rejects a cursor issued for another item', async () => {
      mockPrisma.inventoryTransaction.findMany.mockResolvedValue(
        Array.from({ length: 3 }, (_, i) => makeRow(i)),
      );
      const first = await service.getTransactionHistoryPage('other-item', {
        limit: 2,
      });
      mockPrisma.inventoryTransaction.findMany.mockClear();

      await expect(
        service.getTransactionHistoryPage(ITEM_ID, {
          limit: 2,
          cursor: first.meta.nextCursor!,
        }),
      ).rejects.toMatchObject({ response: { code: 'LIST_CURSOR_INVALID' } });
      expect(mockPrisma.inventoryTransaction.findMany).not.toHaveBeenCalled();
    });
  });

  describe('findTransactionHistoryEntry', () => {
    it('looks up one transaction of the item within tenant and site scope', async () => {
      mockPrisma.inventoryTransaction.findMany.mockResolvedValue([]);

      const result = await service.findTransactionHistoryEntry(ITEM_ID, 'tx-9');

      expect(result).toBeNull();
      expect(mockPrisma.inventoryTransaction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: TENANT_ID,
            site_id: SITE_ID,
            item_id: ITEM_ID,
            id: 'tx-9',
          },
          take: 1,
        }),
      );
    });
  });

  describe('verifyLedgerIntegrity', () => {
    it('should return true when transaction quantity sum equals stock quantity', async () => {
      mockPrisma.inventoryTransaction.findMany.mockResolvedValue([
        { quantity: new Prisma.Decimal('10') },
        { quantity: new Prisma.Decimal('5') },
        { quantity: new Prisma.Decimal('-3') },
      ]);
      mockPrisma.inventoryStock.findFirst.mockResolvedValue({
        quantity_on_hand: 12,
      });

      const result = await service.verifyLedgerIntegrity(ITEM_ID, LOCATION_ID);

      expect(mockPrisma.inventoryTransaction.findMany).toHaveBeenCalledWith({
        where: {
          tenant_id: TENANT_ID,
          item_id: ITEM_ID,
          location_id: LOCATION_ID,
          site_id: 'site-vienna',
        },
      });
      expect(mockPrisma.inventoryStock.findFirst).toHaveBeenCalledWith({
        where: {
          tenant_id: TENANT_ID,
          catalog_item_id: ITEM_ID,
          location_id: LOCATION_ID,
          site_id: 'site-vienna',
        },
      });
      expect(result).toBe(true);
    });

    it('should return false when transaction quantity sum differs from stock quantity', async () => {
      mockPrisma.inventoryTransaction.findMany.mockResolvedValue([
        { quantity: new Prisma.Decimal('10') },
      ]);
      mockPrisma.inventoryStock.findFirst.mockResolvedValue({
        quantity_on_hand: 8,
      });

      const result = await service.verifyLedgerIntegrity(ITEM_ID, LOCATION_ID);

      expect(result).toBe(false);
    });

    it('should return true when no transactions exist and stock is null/0', async () => {
      mockPrisma.inventoryTransaction.findMany.mockResolvedValue([]);
      mockPrisma.inventoryStock.findFirst.mockResolvedValue(null);

      const result = await service.verifyLedgerIntegrity(ITEM_ID, LOCATION_ID);

      expect(result).toBe(true);
    });
  });

  describe('whole-unit check on the resulting stock (AUT-2553)', () => {
    const arrange = (
      unit: string,
      onHandAfter: number,
      bin: Record<string, unknown> = {},
    ) => {
      mockPrisma.inventoryStock.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.catalogItem.findMany.mockResolvedValue([
        { id: ITEM_ID, unit },
      ]);
      mockPrisma.storageLocation.findMany.mockResolvedValue([
        {
          id: LOCATION_ID,
          site_id: SITE_ID,
          type: LocationType.bin,
          name: 'Bin 1',
          ...bin,
        },
      ]);
      mockPrisma.inventoryStock.findMany
        .mockResolvedValueOnce([
          { id: 'stock-1', catalog_item_id: ITEM_ID, location_id: LOCATION_ID },
        ])
        .mockResolvedValueOnce([
          {
            id: 'stock-1',
            catalog_item_id: ITEM_ID,
            location_id: LOCATION_ID,
            quantity_on_hand: onHandAfter,
          },
        ]);
    };

    const book = (
      unit: string,
      onHandAfter: number,
      extra: Partial<RecordTransactionParams> = {},
    ) => {
      arrange(unit, onHandAfter);
      return service.recordTransactions([
        {
          itemId: ITEM_ID,
          locationId: LOCATION_ID,
          quantity: 0.5,
          type: TransactionType.ADJUSTMENT,
          ...extra,
        },
      ]);
    };

    it('rejects a fractional resulting stock of a piece item', async () => {
      await expect(book('pcs', 2.5)).rejects.toMatchObject({
        response: { code: 'STOCK_QUANTITY_NOT_WHOLE' },
      });
    });

    it('rejects a fractional resulting stock of a set item', async () => {
      await expect(book('set', 0.5)).rejects.toMatchObject({
        response: { code: 'STOCK_QUANTITY_NOT_WHOLE' },
      });
    });

    it.each(['l', 'kg', 'm'])(
      'keeps %s items bookable in decimals',
      async (unit) => {
        await expect(book(unit, 2.5)).resolves.toHaveLength(1);
      },
    );

    it('lets a whole result repair legacy fractional stock', async () => {
      await expect(book('pcs', 3)).resolves.toHaveLength(1);
    });

    it('lets a reversal restore legacy fractional stock', async () => {
      await expect(
        book('pcs', 0.5, { reversalOfTransactionId: 'tx-old' }),
      ).resolves.toHaveLength(1);
    });

    describe('inactive bins (AUT-2555)', () => {
      const inactive = { is_active: false, deletedAt: null };
      const line = (
        quantity: number,
        type: TransactionType,
      ): RecordTransactionParams => ({
        itemId: ITEM_ID,
        locationId: LOCATION_ID,
        quantity,
        type,
      });

      it('lets stock leave a deactivated bin', async () => {
        arrange('pcs', 3, inactive);
        await expect(
          service.recordTransactions([line(-2, TransactionType.TRANSFER_OUT)]),
        ).resolves.toHaveLength(1);
      });

      it('lets a value-only revaluation pair (reversal plus re-booking, net zero) run on a deactivated bin', async () => {
        arrange('pcs', 3, inactive);
        await expect(
          service.recordTransactions([
            line(-2, TransactionType.ADJUSTMENT),
            line(2, TransactionType.ADJUSTMENT),
          ]),
        ).resolves.toHaveLength(2);
      });

      it('still blocks a pair that nets to a receipt on a deactivated bin', async () => {
        arrange('pcs', 3, inactive);
        await expect(
          service.recordTransactions([
            line(-1, TransactionType.ADJUSTMENT),
            line(3, TransactionType.ADJUSTMENT),
          ]),
        ).rejects.toMatchObject({ response: { code: 'LOCATION_INACTIVE' } });
      });
    });
  });
});
