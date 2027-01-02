import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { StockMoveService } from './stock-move.service.js';
import { CatalogItemDefaultLocationService } from './catalog-item-default-location.service.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryService } from './inventory.service.js';
import { LedgerService } from './ledger.service.js';
import { InventoryItemMutationsService } from './inventory-item-mutations.service.js';
import { GuardedPriceService } from './guarded-price/guarded-price.service.js';
import { InventoryPatchBodyPipe } from './inventory-patch-body.pipe.js';
import { PurchasePriceInterceptor } from '../permissions/purchase-price-visibility.js';
import { InventoryCostSummaryService } from './inventory-cost-summary.service.js';
import { InventoryMovementSummaryService } from './inventory-movement-summary.service.js';

describe('InventoryController', () => {
  let controller: InventoryController;
  let service: InventoryService;

  const mockInventoryService = {
    checkAvailability: vi.fn(),
    findAll: vi.fn(),
    findAllWithCursor: vi.fn(),
    findOne: vi.fn(),
    createItem: vi.fn(),
  };
  const mockLedgerService = {
    getTransactionHistoryPage: vi.fn(),
    findTransactionHistoryEntry: vi.fn(),
  };
  const mockMutationsService = {
    receiveStock: vi.fn(),
    adjustStock: vi.fn(),
    updateItem: vi.fn(),
    createItemWithInitialStock: vi.fn(),
  };
  const mockGuardedPrice = {
    patchGuardedPrice: vi.fn(),
  };
  const mockCostSummary = { findForCaller: vi.fn() };
  const mockMovementSummary = { findForActiveSite: vi.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [InventoryController],
      providers: [
        { provide: InventoryService, useValue: mockInventoryService },
        { provide: LedgerService, useValue: mockLedgerService },
        {
          provide: InventoryItemMutationsService,
          useValue: mockMutationsService,
        },
        { provide: GuardedPriceService, useValue: mockGuardedPrice },
        { provide: PermissionResolver, useValue: { resolveUser: vi.fn() } },
        { provide: StockMoveService, useValue: { moveWithinSite: vi.fn() } },
        {
          provide: CatalogItemDefaultLocationService,
          useValue: { clearForActiveSite: vi.fn() },
        },
        InventoryPatchBodyPipe,
        { provide: InventoryCostSummaryService, useValue: mockCostSummary },
        {
          provide: InventoryMovementSummaryService,
          useValue: mockMovementSummary,
        },
      ],
    })
      .overrideInterceptor(PurchasePriceInterceptor)
      .useValue({})
      .compile();

    controller = module.get<InventoryController>(InventoryController);
    service = module.get<InventoryService>(InventoryService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findOne', () => {
    const summary = { average_unit_cost: '25.0000' };

    it('adds the purchase figures when the caller may see them', async () => {
      mockInventoryService.findOne.mockResolvedValue({ id: 'item-1' });
      mockCostSummary.findForCaller.mockResolvedValue(summary);

      await expect(controller.findOne('item-1')).resolves.toEqual({
        id: 'item-1',
        cost_summary: summary,
      });
    });

    it('leaves the field out without the purchase cost right', async () => {
      mockInventoryService.findOne.mockResolvedValue({ id: 'item-1' });
      mockCostSummary.findForCaller.mockResolvedValue(undefined);

      await expect(controller.findOne('item-1')).resolves.toStrictEqual({
        id: 'item-1',
      });
    });
  });

  describe('findOne with figures from before ACP (AUT-4904)', () => {
    it('adds the movement summary of the active site', async () => {
      const summary = { months: [] };
      mockInventoryService.findOne.mockResolvedValue({ id: 'item-1' });
      mockCostSummary.findForCaller.mockResolvedValue(undefined);
      mockMovementSummary.findForActiveSite.mockResolvedValueOnce(summary);

      await expect(controller.findOne('item-1')).resolves.toStrictEqual({
        id: 'item-1',
        movement_summary: summary,
      });
      expect(mockMovementSummary.findForActiveSite).toHaveBeenCalledWith(
        'item-1',
      );
    });
  });

  describe('findAll', () => {
    it('should call inventoryService.findAll with parsed params', async () => {
      const mockResult = {
        data: [],
        meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 },
      };
      mockInventoryService.findAll.mockResolvedValue(mockResult);

      const result = await controller.findAll('2', '20', 'test', 'location');

      expect(result).toBe(mockResult);
      expect(service.findAll).toHaveBeenCalledWith({
        page: 2,
        pageSize: 20,
        search: 'test',
        location: 'location',
        brand: undefined,
        brandId: undefined,
      });
    });

    it('should forward a requested sort to inventoryService.findAll', async () => {
      await controller.findAll(
        '1',
        '10',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        'sku',
        'desc',
      );

      expect(service.findAll).toHaveBeenCalledWith(
        expect.objectContaining({ sortField: 'sku', sortDirection: 'desc' }),
      );
    });

    it('should forward the vendor brand filters to inventoryService.findAll', async () => {
      await controller.findAll(
        '1',
        '10',
        undefined,
        undefined,
        undefined,
        undefined,
        'v-1',
        'v-2',
      );

      expect(service.findAll).toHaveBeenCalledWith(
        expect.objectContaining({ vendorId: 'v-1', notVendorId: 'v-2' }),
      );
    });

    it('leaves page and pageSize to the service default of 50', async () => {
      await controller.findAll();

      expect(service.findAll).toHaveBeenCalledWith({
        page: undefined,
        pageSize: undefined,
        search: undefined,
        location: undefined,
        brand: undefined,
        brandId: undefined,
      });
    });

    it.each([
      ['page', 'abc', undefined],
      ['pageSize', undefined, '-1'],
    ])(
      'rejects an invalid %s with INVALID_PAGINATION',
      async (_n, page, size) => {
        await expect(controller.findAll(page, size)).rejects.toMatchObject({
          response: { code: 'INVALID_PAGINATION' },
        });
      },
    );

    it.each(['-1', '0', 'abc', '1.5'])(
      'rejects cursor-mode limit=%s with INVALID_PAGINATION',
      async (limit) => {
        const call = controller.findAll(
          ...([
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            limit,
            'cursor',
          ] as unknown as Parameters<typeof controller.findAll>),
        );
        await expect(call).rejects.toMatchObject({
          response: { code: 'INVALID_PAGINATION' },
        });
      },
    );

    it('rejects limit in page mode', async () => {
      await expect(
        controller.findAll(
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          '10',
        ),
      ).rejects.toMatchObject({ response: { code: 'INVALID_PAGINATION' } });
    });
  });

  describe('getHistory (AUT-1308, AUT-1454)', () => {
    const ID_25 = '00000000-0000-4000-8000-000000000025';
    const newestPage = () => ({
      data: Array.from({ length: 20 }, (_, index) => ({
        id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      })),
      meta: { nextCursor: 'next', hasNextPage: true, limit: 20 },
    });

    beforeEach(() => {
      mockLedgerService.getTransactionHistoryPage.mockReset();
      mockLedgerService.findTransactionHistoryEntry.mockReset();
      mockLedgerService.getTransactionHistoryPage.mockResolvedValue(
        newestPage(),
      );
    });

    it('requests the default page of 20 and returns the page meta', async () => {
      const result = await controller.getHistory('item-1');
      expect(mockLedgerService.getTransactionHistoryPage).toHaveBeenCalledWith(
        'item-1',
        { limit: 20, cursor: undefined },
      );
      expect(result.data).toHaveLength(20);
      expect(result.meta.nextCursor).toBe('next');
    });

    it('passes cursor and limit through', async () => {
      await controller.getHistory('item-1', undefined, 'abc', '50');
      expect(mockLedgerService.getTransactionHistoryPage).toHaveBeenCalledWith(
        'item-1',
        { limit: 50, cursor: 'abc' },
      );
    });

    it('rejects an invalid limit', async () => {
      await expect(
        controller.getHistory('item-1', undefined, undefined, '0'),
      ).rejects.toThrow(BadRequestException);
      await expect(
        controller.getHistory('item-1', undefined, undefined, '101'),
      ).rejects.toThrow(BadRequestException);
    });

    it('appends the linked movement when it is not on the first page', async () => {
      mockLedgerService.findTransactionHistoryEntry.mockResolvedValue({
        id: ID_25,
      });
      const result = await controller.getHistory('item-1', ID_25);
      expect(result.data).toHaveLength(21);
      expect(result.data[20]).toEqual({ id: ID_25 });
    });

    it('does not look up a linked movement that is already on the page', async () => {
      const first = newestPage().data[3].id;
      await controller.getHistory('item-1', first);
      expect(
        mockLedgerService.findTransactionHistoryEntry,
      ).not.toHaveBeenCalled();
    });

    it('does not look up a linked movement on follow-up pages', async () => {
      await controller.getHistory('item-1', ID_25, 'abc');
      expect(
        mockLedgerService.findTransactionHistoryEntry,
      ).not.toHaveBeenCalled();
    });

    it('ignores a malformed or unknown movement id instead of failing', async () => {
      mockLedgerService.findTransactionHistoryEntry.mockResolvedValue(null);
      expect(
        (await controller.getHistory('item-1', 'not-a-uuid')).data,
      ).toHaveLength(20);
      expect(
        (
          await controller.getHistory(
            'item-1',
            '00000000-0000-4000-8000-999999999999',
          )
        ).data,
      ).toHaveLength(20);
    });
  });

  describe('createItem', () => {
    const base = { sku: 'A-1', name: 'Teil', cost_price: 1, retail_price: 2 };

    it('uses the plain create path without opening stock', async () => {
      mockInventoryService.createItem.mockResolvedValue({ id: 'i1' });
      await expect(controller.createItem(base)).resolves.toEqual({ id: 'i1' });
      expect(
        mockMutationsService.createItemWithInitialStock,
      ).not.toHaveBeenCalled();
    });

    it('books opening stock through the mutations service in one step', async () => {
      const initial_stock = { locationId: 'loc-1', quantity: 2 };
      mockMutationsService.createItemWithInitialStock.mockResolvedValue({
        id: 'i2',
      });
      await expect(
        controller.createItem({ ...base, initial_stock }),
      ).resolves.toEqual({ id: 'i2' });
      expect(
        mockMutationsService.createItemWithInitialStock,
      ).toHaveBeenCalledWith({ ...base, initial_stock });
    });
  });
});
