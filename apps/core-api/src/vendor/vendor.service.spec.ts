import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VendorService } from './vendor.service.js';

describe('VendorService', () => {
  let service: VendorService;

  const mockPrisma = {
    vendor: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    brand: {
      count: jest.fn(),
    },
    vendorArticle: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
    purchaseOrder: {
      count: jest.fn(),
    },
    purchaseInvoice: {
      count: jest.fn(),
    },
    vehiclePurchase: {
      count: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VendorService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: TenantContextService,
          useValue: { getTenantId: jest.fn().mockResolvedValue('tenant-1') },
        },
        {
          provide: SiteContextService,
          useValue: { getSiteId: jest.fn().mockResolvedValue('site-1') },
        },
      ],
    }).compile();

    service = module.get<VendorService>(VendorService);
    jest.clearAllMocks();
  });

  describe('create', () => {
    const base = { name: 'ZZ', email: 'a@b.at', accountNumber: 'ZZ-1' };

    it('omits supportedBrands connect when brandIds is empty', async () => {
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-1' });

      await service.create({ ...base, brandIds: [] });

      expect(mockPrisma.brand.count).not.toHaveBeenCalled();
      const arg = mockPrisma.vendor.create.mock.calls[0][0];
      expect(arg.data.tenant_id).toBe('tenant-1');
      expect(arg.data.supportedBrands).toBeUndefined();
    });

    it('connects brands when brandIds are given', async () => {
      mockPrisma.brand.count.mockResolvedValue(2);
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-1' });

      await service.create({ ...base, brandIds: [1, 2] });

      const arg = mockPrisma.vendor.create.mock.calls[0][0];
      expect(arg.data.supportedBrands).toEqual({
        connect: [{ id: 1 }, { id: 2 }],
      });
    });

    it('rejects brands of another tenant with 400', async () => {
      mockPrisma.brand.count.mockResolvedValue(1);

      await expect(
        service.create({ ...base, brandIds: [1, 2] }),
      ).rejects.toThrow(BadRequestException);
      expect(mockPrisma.vendor.create).not.toHaveBeenCalled();
    });
  });

  it('deletes vendor when unlinked', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.purchaseOrder.count.mockResolvedValue(0);
    mockPrisma.purchaseInvoice.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
    mockPrisma.vendorArticle.count.mockResolvedValue(0);
    mockPrisma.vendor.deleteMany.mockResolvedValue({ id: 'v-1', count: 1 });

    await service.remove('v-1');

    expect(mockPrisma.vendor.deleteMany).toHaveBeenCalledWith({
      where: { id: 'v-1', tenant_id: 'tenant-1' },
    });
  });

  it('blocks delete when purchase records are linked', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.purchaseOrder.count.mockResolvedValue(1);
    mockPrisma.purchaseInvoice.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
    mockPrisma.vendorArticle.count.mockResolvedValue(0);

    await expect(service.remove('v-1')).rejects.toThrow(BadRequestException);
  });

  it('blocks delete when vehicle purchases are linked', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.purchaseOrder.count.mockResolvedValue(0);
    mockPrisma.purchaseInvoice.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(1);
    mockPrisma.vendorArticle.count.mockResolvedValue(0);

    await expect(service.remove('v-1')).rejects.toThrow(BadRequestException);
  });

  it('counts links tenant-wide (no site filter) and reports code and counts', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.purchaseOrder.count.mockResolvedValue(2);
    mockPrisma.purchaseInvoice.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(1);
    mockPrisma.vendorArticle.count.mockResolvedValue(0);

    await expect(service.remove('v-1')).rejects.toMatchObject({
      response: {
        code: 'VENDOR_HAS_LINKED_RECORDS',
        purchaseOrders: '2',
        purchaseInvoices: '0',
        vehiclePurchases: '1',
        vendorArticles: '0',
      },
    });
    expect(mockPrisma.purchaseOrder.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', vendor_id: 'v-1' },
    });
    expect(mockPrisma.vehiclePurchase.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', vendor_id: 'v-1' },
    });
    expect(mockPrisma.vendor.deleteMany).not.toHaveBeenCalled();
  });

  it('blocks delete when vendor articles are linked', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.purchaseOrder.count.mockResolvedValue(0);
    mockPrisma.purchaseInvoice.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
    mockPrisma.vendorArticle.count.mockResolvedValue(1);

    await expect(service.remove('v-1')).rejects.toThrow(BadRequestException);
  });

  it('throws not found when vendor is missing', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue(null);
    await expect(service.remove('missing')).rejects.toThrow(NotFoundException);
  });

  describe('getArticles', () => {
    it('returns vendor articles with tenant and vendor scoping', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'v-1',
        tenant_id: 'tenant-1',
      });
      mockPrisma.vendorArticle.findMany.mockResolvedValue([
        {
          id: 'va-1',
          tenant_id: 'tenant-1',
          vendor_id: 'v-1',
          vendor_article_no: 'ART-100',
          catalog_item: { id: 'c-1', sku: 'SKU-1', name: 'Brake Pad' },
        },
      ]);

      const result = await service.getArticles('v-1');

      expect(mockPrisma.vendor.findFirst).toHaveBeenCalledWith({
        where: { id: 'v-1', tenant_id: 'tenant-1' },
      });
      expect(mockPrisma.vendorArticle.findMany).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', vendor_id: 'v-1' },
        include: {
          catalog_item: {
            select: {
              id: true,
              sku: true,
              name: true,
            },
          },
        },
        orderBy: {
          vendor_article_no: 'asc',
        },
      });
      expect(result).toHaveLength(1);
      expect(result[0].vendor_article_no).toBe('ART-100');
    });

    it('throws not found when vendor does not exist for tenant', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue(null);
      await expect(service.getArticles('missing')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
