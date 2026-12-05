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
  };
  const mockMutationsService = {
    receiveStock: jest.fn(),
    adjustStock: jest.fn(),
    updateItem: jest.fn(),
  };
  const mockGuardedPrice = {
    patchGuardedPrice: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [InventoryController],
      providers: [
        { provide: InventoryService, useValue: mockInventoryService },
        {
          provide: LedgerService,
          useValue: { getTransactionHistory: jest.fn() },
        },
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
});
