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

describe('InventoryController', () => {
  let controller: InventoryController;
  let service: InventoryService;

  const mockInventoryService = {
    checkAvailability: jest.fn(),
    findAll: jest.fn(),
    findAllWithCursor: jest.fn(),
    findOne: jest.fn(),
    createItem: jest.fn(),
  };
  const mockLedgerService = { getTransactionHistory: jest.fn() };
  const mockMutationsService = {
    receiveStock: jest.fn(),
    adjustStock: jest.fn(),
    updateItem: jest.fn(),
    createItemWithInitialStock: jest.fn(),
  };
  const mockGuardedPrice = {
    patchGuardedPrice: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [InventoryController],
      providers: [
        { provide: InventoryService, useValue: mockInventoryService },
        { provide: LedgerService, useValue: mockLedgerService },
        { provide: InventoryItemMutationsService, useValue: mockMutationsService },
        { provide: GuardedPriceService, useValue: mockGuardedPrice },
        { provide: PermissionResolver, useValue: { resolveUser: jest.fn() } },
        { provide: StockMoveService, useValue: { moveWithinSite: jest.fn() } },
        {
          provide: CatalogItemDefaultLocationService,
          useValue: { clearForActiveSite: jest.fn() },
        },
        InventoryPatchBodyPipe,
      ],
    }).compile();

    controller = module.get<InventoryController>(InventoryController);
    service = module.get<InventoryService>(InventoryService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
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
      await controller.findAll('1', '10', undefined, undefined, undefined, undefined, 'sku', 'desc');

      expect(service.findAll).toHaveBeenCalledWith(
        expect.objectContaining({ sortField: 'sku', sortDirection: 'desc' }),
      );
    });

    it('should use default values for page and pageSize', async () => {
      await controller.findAll();

      expect(service.findAll).toHaveBeenCalledWith({
        page: 1,
        pageSize: 10,
        search: undefined,
        location: undefined,
        brand: undefined,
        brandId: undefined,
      });
    });
  });

  describe('getHistory (AUT-1308)', () => {
    const ID_25 = '00000000-0000-4000-8000-000000000025';
    const ID_3 = '00000000-0000-4000-8000-000000000003';
    const rows = Array.from({ length: 30 }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}` }));

    beforeEach(() => {
      mockLedgerService.getTransactionHistory.mockResolvedValue(rows);
    });

    it('returns the 20 newest movements without a movement parameter', async () => {
      const result = await controller.getHistory('item-1');
      expect(result).toHaveLength(20);
    });

    it('appends the linked movement when it is older than the 20 newest', async () => {
      const result = await controller.getHistory('item-1', ID_25);
      expect(result).toHaveLength(21);
      expect(result[20]).toEqual({ id: ID_25 });
    });

    it('does not duplicate a linked movement that is already in the newest 20', async () => {
      const result = await controller.getHistory('item-1', ID_3);
      expect(result).toHaveLength(20);
    });

    it('ignores a malformed movement id instead of failing', async () => {
      const result = await controller.getHistory('item-1', 'not-a-uuid');
      expect(result).toHaveLength(20);
    });

    it('ignores an unknown movement', async () => {
      const result = await controller.getHistory('item-1', '00000000-0000-4000-8000-999999999999');
      expect(result).toHaveLength(20);
    });
  });

  describe('createItem', () => {
    const base = { sku: 'A-1', name: 'Teil', cost_price: 1, retail_price: 2 };

    it('uses the plain create path without opening stock', async () => {
      mockInventoryService.createItem.mockResolvedValue({ id: 'i1' });
      await expect(controller.createItem(base)).resolves.toEqual({ id: 'i1' });
      expect(mockMutationsService.createItemWithInitialStock).not.toHaveBeenCalled();
    });

    it('books opening stock through the mutations service in one step', async () => {
      const initial_stock = { locationId: 'loc-1', quantity: 2 };
      mockMutationsService.createItemWithInitialStock.mockResolvedValue({ id: 'i2' });
      await expect(controller.createItem({ ...base, initial_stock })).resolves.toEqual({ id: 'i2' });
      expect(mockMutationsService.createItemWithInitialStock).toHaveBeenCalledWith({ ...base, initial_stock });
    });
  });
});
