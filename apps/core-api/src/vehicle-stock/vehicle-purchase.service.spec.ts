import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  Prisma,
  VehicleAcquisitionKind,
  VehicleInventoryRole,
  VehicleLedgerEntryType,
  VehiclePurchaseSellerType,
  VehiclePurchaseStatus,
  VehicleStockStatus,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VEHICLE_IDENTITY_RESET } from '../vehicle/vehicle-identity.util.js';
import { VehicleLedgerService } from './vehicle-ledger.service.js';
import { VehiclePurchaseService } from './vehicle-purchase.service.js';

describe('VehiclePurchaseService', () => {
  const tenantId = 'tenant-1';
  const purchaseId = 'purchase-1';
  const vehicleId = 'vehicle-1';
  let service: VehiclePurchaseService;
  let prisma: {
    $transaction: jest.Mock;
    vehiclePurchase: {
      create: jest.Mock;
      updateMany: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
      deleteMany: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
    };
    vehicle: {
      create: jest.Mock;
      findFirst: jest.Mock;
      updateMany: jest.Mock;
    };
    financeSettings: { upsert: jest.Mock; update: jest.Mock };
    vendor: { findFirst: jest.Mock };
    customer: { findFirst: jest.Mock };
    brand: { findFirst: jest.Mock };
    vehicleMakeAlias: { findFirst: jest.Mock };
    vehicleParty: { findMany: jest.Mock };
    workshopOrder: { findMany: jest.Mock };
    storageLocation: { findFirst: jest.Mock };
    vehicleLedgerEntry: { count: jest.Mock };
    user: { findUnique: jest.Mock };
    tenantMember: { findFirst: jest.Mock };
    siteMembership: { findFirst: jest.Mock };
    $queryRaw: jest.Mock;
  };
  let tenantContext: { getTenantId: jest.Mock };
  let ledger: { append: jest.Mock };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(),
      vehiclePurchase: {
        create: jest.fn(),
        updateMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        deleteMany: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      vehicle: {
        create: jest.fn(),
        findFirst: jest.fn(),
        updateMany: jest.fn(),
      },
      financeSettings: {
        upsert: jest.fn(),
        update: jest.fn(),
      },
      vendor: { findFirst: jest.fn() },
      customer: { findFirst: jest.fn() },
      brand: { findFirst: jest.fn().mockResolvedValue(null) },
      vehicleMakeAlias: { findFirst: jest.fn().mockResolvedValue(null) },
      vehicleParty: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      storageLocation: { findFirst: jest.fn() },
      vehicleLedgerEntry: { count: jest.fn() },
      user: { findUnique: jest.fn() },
      tenantMember: { findFirst: jest.fn() },
      siteMembership: { findFirst: jest.fn() },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: 'site-1', is_active: true }]),
    };
    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof prisma) => Promise<unknown>) =>
        callback(prisma),
    );
    tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(tenantId),
      getAuthenticatedUser: jest.fn().mockReturnValue({ userId: 'fb-user-1' }),
    } as any;
    ledger = { append: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VehiclePurchaseService,
        { provide: PrismaService, useValue: prisma },
        { provide: TenantContextService, useValue: tenantContext },
        {
          provide: SiteContextService,
          useValue: {
            getSiteId: jest.fn().mockResolvedValue('site-1'),
            listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
          },
        },
        { provide: VehicleLedgerService, useValue: ledger },
      ],
    }).compile();

    service = module.get(VehiclePurchaseService);
  });

  describe('checkVin', () => {
    it('reports an active stock vehicle of the current tenant', async () => {
      prisma.vehicle.findFirst.mockResolvedValue({ id: vehicleId });

      await expect(service.checkVin('zfa31200000ua0203')).resolves.toEqual({
        inStock: true,
        vehicleId,
        knownVehicleId: vehicleId,
      });
      expect(prisma.vehicle.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: tenantId }),
        }),
      );
    });

    it('reports a free VIN', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(null);

      await expect(service.checkVin('ZFA31200000UA0203')).resolves.toEqual({
        inStock: false,
        vehicleId: null,
        knownVehicleId: null,
      });
    });
  });

  describe('create', () => {
    it('refuses a draft for a VIN already in dealer stock, before any purchase row is written', async () => {
      prisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      prisma.vehicle.findFirst.mockResolvedValue({ id: vehicleId });

      await expect(
        service.create({
          seller_type: VehiclePurchaseSellerType.VENDOR,
          vendor_id: 'vendor-1',
          vin: 'zfa31200000ua0203',
          make: 'Fiat',
          model: '500',
          year: 2020,
          purchase_price: 8000,
        }),
      ).rejects.toMatchObject({
        response: { code: 'VEHICLE_PURCHASE_VIN_IN_STOCK', vehicleId },
      });
      expect(prisma.vehiclePurchase.create).not.toHaveBeenCalled();
    });

    it.each([
      ['123', 'VEHICLE_PURCHASE_VIN_INVALID', { vin: '123' }],
      ['blank VIN', 'VEHICLE_PURCHASE_VIN_INVALID', { vin: '   ' }],
      [
        'VIN with I/O/Q',
        'VEHICLE_PURCHASE_VIN_INVALID',
        { vin: 'WVWZZZ1JZXW00000I' },
      ],
      ['blank make', 'VEHICLE_PURCHASE_MAKE_REQUIRED', { make: '   ' }],
      ['blank model', 'VEHICLE_PURCHASE_MODEL_REQUIRED', { model: '' }],
      ['year 2099', 'VEHICLE_PURCHASE_YEAR_INVALID', { year: 2099 }],
      [
        'year after next year',
        'VEHICLE_PURCHASE_YEAR_INVALID',
        { year: new Date().getUTCFullYear() + 2 },
      ],
    ])(
      'rejects %s with 400 and a public error code',
      async (_label, code, override) => {
        await expect(
          service.create({
            seller_type: VehiclePurchaseSellerType.VENDOR,
            vendor_id: 'vendor-1',
            vin: 'WVWZZZ1JZXW000001',
            make: 'Peugeot',
            model: '308',
            year: 2024,
            purchase_price: 10000,
            ...override,
          }),
        ).rejects.toMatchObject({
          status: 400,
          response: expect.objectContaining({ code }),
        });
        expect(prisma.vehiclePurchase.create).not.toHaveBeenCalled();
      },
    );

    it('accepts the year after the current one', async () => {
      prisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      prisma.financeSettings.upsert.mockResolvedValue({ id: 'settings-1' });
      prisma.financeSettings.update.mockResolvedValue({
        next_vehicle_purchase_number: 2,
      });
      prisma.vehiclePurchase.create.mockResolvedValue({ id: purchaseId });

      await service.create({
        seller_type: VehiclePurchaseSellerType.VENDOR,
        vendor_id: 'vendor-1',
        vin: 'WVWZZZ1JZXW000001',
        make: 'Peugeot',
        model: '308',
        year: new Date().getUTCFullYear() + 1,
        purchase_price: 10000,
      });

      expect(prisma.vehiclePurchase.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          year: new Date().getUTCFullYear() + 1,
        }),
      });
    });

    it('throws BadRequestException if vendor_id is missing for VENDOR seller_type', async () => {
      await expect(
        service.create({
          seller_type: VehiclePurchaseSellerType.VENDOR,
          vin: 'WVWZZZ1JZXW000001',
          make: 'Peugeot',
          model: '308',
          year: 2024,
          purchase_price: 10000,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws BadRequestException if customer_id is missing for CUSTOMER seller_type', async () => {
      await expect(
        service.create({
          seller_type: VehiclePurchaseSellerType.CUSTOMER,
          vin: 'WVWZZZ1JZXW000001',
          make: 'Peugeot',
          model: '308',
          year: 2024,
          purchase_price: 10000,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws NotFoundException when vendor does not exist in tenant', async () => {
      prisma.vendor.findFirst.mockResolvedValue(null);

      await expect(
        service.create({
          seller_type: VehiclePurchaseSellerType.VENDOR,
          vendor_id: 'non-existent-vendor',
          vin: 'WVWZZZ1JZXW000001',
          make: 'Peugeot',
          model: '308',
          year: 2024,
          purchase_price: 10000,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws NotFoundException when storage location does not exist in tenant', async () => {
      prisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      prisma.storageLocation.findFirst.mockResolvedValue(null);

      await expect(
        service.create({
          seller_type: VehiclePurchaseSellerType.VENDOR,
          vendor_id: 'vendor-1',
          location_id: 'missing-loc',
          vin: 'WVWZZZ1JZXW000001',
          make: 'Peugeot',
          model: '308',
          year: 2024,
          purchase_price: 10000,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('updateDraft', () => {
    it('canonicalizes a VIN when updating a draft vehicle purchase', async () => {
      const draftPurchase = {
        id: purchaseId,
        site_id: 'site-1',
        status: VehiclePurchaseStatus.DRAFT,
        seller_type: VehiclePurchaseSellerType.VENDOR,
        vendor_id: 'vendor-1',
        customer_id: null,
      };
      prisma.vehiclePurchase.findFirst
        .mockResolvedValueOnce(draftPurchase)
        .mockResolvedValueOnce({ ...draftPurchase, vin: 'VF1ABC12345678901' });
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });

      await service.updateDraft(purchaseId, { vin: ' vf1abc12345678901 ' });

      expect(prisma.vehiclePurchase.updateMany).toHaveBeenCalledWith({
        where: {
          id: purchaseId,
          tenant_id: tenantId,
          site_id: 'site-1',
          status: VehiclePurchaseStatus.DRAFT,
        },
        data: expect.objectContaining({ vin: 'VF1ABC12345678901' }),
      });
    });

    it.each([
      ['VIN 123', { vin: '123' }, 'VEHICLE_PURCHASE_VIN_INVALID'],
      ['blank VIN', { vin: '   ' }, 'VEHICLE_PURCHASE_VIN_INVALID'],
      ['blank make', { make: ' ' }, 'VEHICLE_PURCHASE_MAKE_REQUIRED'],
      ['blank model', { model: ' ' }, 'VEHICLE_PURCHASE_MODEL_REQUIRED'],
      ['year 2099', { year: 2099 }, 'VEHICLE_PURCHASE_YEAR_INVALID'],
    ])(
      'rejects %s on PATCH with 400 and a public error code',
      async (_label, dto, code) => {
        await expect(
          service.updateDraft(purchaseId, dto),
        ).rejects.toMatchObject({
          status: 400,
          response: expect.objectContaining({ code }),
        });
        expect(prisma.vehiclePurchase.updateMany).not.toHaveBeenCalled();
      },
    );

    it('throws ConflictException when updating non-draft purchase', async () => {
      prisma.vehiclePurchase.findFirst.mockResolvedValue({
        id: purchaseId,
        status: VehiclePurchaseStatus.RECEIVED,
      });

      await expect(
        service.updateDraft(purchaseId, { make: 'Toyota' }),
      ).rejects.toThrow(
        new ConflictException({
          code: 'VEHICLE_PURCHASE_NOT_DRAFT',
          message: 'Only DRAFT purchases can be updated',
        }),
      );
    });

    it('throws BadRequestException when updating to VENDOR without vendor_id', async () => {
      prisma.vehiclePurchase.findFirst.mockResolvedValue({
        id: purchaseId,
        status: VehiclePurchaseStatus.DRAFT,
        seller_type: VehiclePurchaseSellerType.CUSTOMER,
        customer_id: 'cust-1',
        vendor_id: null,
      });

      await expect(
        service.updateDraft(purchaseId, {
          seller_type: VehiclePurchaseSellerType.VENDOR,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws ConflictException if updateMany returns count 0 (concurrent update)', async () => {
      const draftPurchase = {
        id: purchaseId,
        status: VehiclePurchaseStatus.DRAFT,
        seller_type: VehiclePurchaseSellerType.VENDOR,
        vendor_id: 'vendor-1',
        customer_id: null,
      };
      prisma.vehiclePurchase.findFirst.mockResolvedValue(draftPurchase);
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.updateDraft(purchaseId, { make: 'Ford' }),
      ).rejects.toThrow(
        new ConflictException({
          code: 'VEHICLE_PURCHASE_NOT_DRAFT',
          message: 'Only DRAFT purchases can be updated',
        }),
      );
    });

    it('rejects one of two concurrent updates based on the same draft read', async () => {
      const readVersion = new Date('2026-08-29T12:00:00.000Z');
      let currentPurchase = {
        id: purchaseId,
        site_id: 'site-1',
        status: VehiclePurchaseStatus.DRAFT,
        seller_type: VehiclePurchaseSellerType.VENDOR,
        vendor_id: 'vendor-1',
        customer_id: null,
        updatedAt: readVersion,
      };
      prisma.vehiclePurchase.findFirst.mockImplementation(async () => ({
        ...currentPurchase,
      }));
      prisma.vehiclePurchase.updateMany.mockImplementation(
        async ({
          where,
          data,
        }: {
          where: { updatedAt?: Date };
          data: object;
        }) => {
          if (
            where.updatedAt?.getTime() !== currentPurchase.updatedAt.getTime()
          ) {
            return { count: 0 };
          }
          currentPurchase = {
            ...currentPurchase,
            ...data,
            updatedAt: new Date('2026-08-29T12:00:01.000Z'),
          };
          return { count: 1 };
        },
      );

      const results = await Promise.allSettled([
        service.updateDraft(purchaseId, { make: 'Peugeot' }),
        service.updateDraft(purchaseId, { make: 'Volkswagen' }),
      ]);

      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const rejected = results.find((result) => result.status === 'rejected');
      expect(rejected).toBeDefined();
      expect(rejected).toMatchObject({ reason: expect.any(ConflictException) });
      expect(prisma.vehiclePurchase.updateMany).toHaveBeenCalledWith({
        where: {
          id: purchaseId,
          tenant_id: tenantId,
          site_id: 'site-1',
          status: VehiclePurchaseStatus.DRAFT,
          updatedAt: readVersion,
        },
        data: expect.objectContaining({ make: expect.any(String) }),
      });
    });
  });

  describe('receive', () => {
    const defaultDraftPurchase = {
      id: purchaseId,
      site_id: 'site-1',
      vin: 'VF1ABC12345678901',
      make: 'Volkswagen',
      model: 'Golf',
      year: 2018,
      engine_code: null,
      plate: 'NEW-1',
      color: null,
      mileage: null,
      key_number: null,
      registration_certificate_no: null,
      location_id: 'location-1',
      customer_id: null,
      purchase_price: 10000,
      status: VehiclePurchaseStatus.DRAFT,
    };

    beforeEach(() => {
      prisma.storageLocation.findFirst.mockResolvedValue({
        id: 'location-1',
        site_id: 'site-1',
        type: 'vehicle_lot',
        deletedAt: null,
      });
      prisma.vehiclePurchase.findFirst.mockImplementation(
        (args: { select?: { site_id?: boolean } }) => {
          if (args?.select?.site_id) {
            return Promise.resolve({ site_id: 'site-1' });
          }
          return Promise.resolve(defaultDraftPurchase);
        },
      );
    });

    it('throws ConflictException when purchase is not in DRAFT status', async () => {
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.receive(purchaseId)).rejects.toThrow(
        new ConflictException({
          code: 'VEHICLE_PURCHASE_NOT_DRAFT',
          message: 'Purchase is not in DRAFT status',
        }),
      );
    });

    it('throws NotFoundException when purchase is missing after draft update', async () => {
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.findFirst.mockResolvedValue(null);

      await expect(service.receive(purchaseId)).rejects.toThrow(
        new NotFoundException({
          code: 'VEHICLE_PURCHASE_NOT_FOUND',
          message: `Vehicle purchase ${purchaseId} not found`,
        }),
      );
    });

    it('clears identity fields when receiving a purchase changes a reused vehicle plate', async () => {
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.findFirst.mockResolvedValue({
        ...defaultDraftPurchase,
        vin: ' vf1abc12345678901 ',
      });
      prisma.vehicle.findFirst.mockResolvedValue({
        id: vehicleId,
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        plate: 'OLD-1',
        inventory_role: VehicleInventoryRole.CUSTOMER,
        stock_status: VehicleStockStatus.IN_STOCK,
      });
      prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.update.mockResolvedValue({
        id: purchaseId,
        vehicle_id: vehicleId,
      });

      // A replaced plate is confirmed first (AUT-3577).
      await service.receive(purchaseId, true);

      expect(prisma.vehicle.findFirst).toHaveBeenCalledWith({
        where: { tenant_id: tenantId, vin: 'VF1ABC12345678901' },
      });

      expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: vehicleId, tenant_id: tenantId }),
        data: expect.objectContaining({
          plate: 'NEW-1',
          ...VEHICLE_IDENTITY_RESET,
        }),
      });
      // Taking a customer's vehicle into stock clears its owner (lock, then customer_id).
      expect(prisma.vehicle.updateMany).toHaveBeenLastCalledWith({
        where: { id: vehicleId, tenant_id: tenantId },
        data: { customer_id: null },
      });
    });

    it('AUT-4284: names the fields cleared when the stock intake removes the owner', async () => {
      const field = { key: 'nr', label: 'Nummer', label_en: null };
      Object.assign(prisma, {
        customFieldDefinition: {
          findMany: jest.fn().mockResolvedValue([field]),
        },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
      });
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.findFirst.mockResolvedValue(defaultDraftPurchase);
      prisma.vehicle.findFirst.mockResolvedValue({
        id: vehicleId,
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        plate: 'NEW-1',
        inventory_role: VehicleInventoryRole.CUSTOMER,
        stock_status: VehicleStockStatus.IN_STOCK,
        customer_id: 'cust-old',
        custom_fields: { nr: 'FL-1' },
      });
      prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.update.mockResolvedValue({
        id: purchaseId,
        vehicle_id: vehicleId,
      });

      await expect(service.receive(purchaseId, true)).resolves.toMatchObject({
        cleared_custom_fields: [field],
      });
    });

    it('passes the overwrite confirmation through to the vehicle update', async () => {
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.findFirst.mockResolvedValue({
        ...defaultDraftPurchase,
        year: 2026,
      });
      prisma.vehicle.findFirst.mockResolvedValue({
        id: vehicleId,
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        plate: 'NEW-1',
        inventory_role: VehicleInventoryRole.CUSTOMER,
        stock_status: VehicleStockStatus.IN_STOCK,
      });
      prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.update.mockResolvedValue({
        id: purchaseId,
        vehicle_id: vehicleId,
      });

      await service.receive(purchaseId, true);

      expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: vehicleId, tenant_id: tenantId }),
        data: expect.objectContaining({ year: 2026 }),
      });
    });

    it('does not clear identity fields when receiving a purchase with an equivalent normalized plate', async () => {
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.findFirst.mockResolvedValue({
        ...defaultDraftPurchase,
        plate: 'PL-1',
      });
      prisma.vehicle.findFirst.mockResolvedValue({
        id: vehicleId,
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        plate: ' pl-1 ',
        inventory_role: VehicleInventoryRole.CUSTOMER,
        stock_status: VehicleStockStatus.IN_STOCK,
      });
      prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

      await service.receive(purchaseId);

      const updateData = prisma.vehicle.updateMany.mock.calls[0][0].data;
      for (const resetKey of Object.keys(VEHICLE_IDENTITY_RESET)) {
        expect(updateData).not.toHaveProperty(resetKey);
      }
    });

    it.each([
      ['a blank VIN', { vin: '   ' }, 'VEHICLE_PURCHASE_VIN_INVALID'],
      ['no VIN', { vin: null }, 'VEHICLE_PURCHASE_VIN_INVALID'],
      ['VIN 123', { vin: '123' }, 'VEHICLE_PURCHASE_VIN_INVALID'],
      ['a blank make', { make: '  ' }, 'VEHICLE_PURCHASE_MAKE_REQUIRED'],
      ['year 2099', { year: 2099 }, 'VEHICLE_PURCHASE_YEAR_INVALID'],
    ])(
      'rejects receiving a legacy draft with %s with 422',
      async (_label, override, code) => {
        prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });
        prisma.vehiclePurchase.findFirst.mockResolvedValue({
          ...defaultDraftPurchase,
          ...override,
        });

        await expect(service.receive(purchaseId)).rejects.toMatchObject({
          status: 422,
          response: expect.objectContaining({ code }),
        });
        expect(prisma.vehicle.create).not.toHaveBeenCalled();
        expect(ledger.append).not.toHaveBeenCalled();
      },
    );

    it('still receives a trade-in purchase without a VIN as a VIN-less vehicle', async () => {
      const purchase = {
        ...defaultDraftPurchase,
        acquisition_kind: VehicleAcquisitionKind.TRADE_IN,
        vin: null,
      };
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.findFirst
        .mockResolvedValueOnce(purchase)
        .mockResolvedValueOnce({ ...purchase, vehicle_id: vehicleId });
      prisma.vehicle.create.mockResolvedValue({ id: vehicleId, vin: null });

      await service.receive(purchaseId);

      expect(prisma.vehicle.findFirst).not.toHaveBeenCalled();
      expect(prisma.vehicle.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ vin: null }),
      });
    });

    it('rejects receiving a reused vehicle after identity resolution advances the generation', async () => {
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.findFirst.mockResolvedValue(defaultDraftPurchase);
      prisma.vehicle.findFirst.mockResolvedValue({
        id: vehicleId,
        vin: 'VF1ABC12345678901',
        plate: 'OLD-1',
        identity_resolution_generation: 'generation-1',
        identity_resolution_token: null,
        inventory_role: VehicleInventoryRole.CUSTOMER,
        stock_status: VehicleStockStatus.IN_STOCK,
      });
      prisma.vehicle.updateMany.mockImplementation(async ({ where }) => ({
        count: where.identity_resolution_generation === 'generation-2' ? 1 : 0,
      }));

      await expect(service.receive(purchaseId)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(ledger.append).not.toHaveBeenCalled();
    });

    it('throws ConflictException when creating a vehicle encounters P2002 duplicate key', async () => {
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.findFirst.mockResolvedValue(defaultDraftPurchase);
      prisma.vehicle.findFirst.mockResolvedValue(null);

      const p2002Error = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint violation',
        { code: 'P2002', clientVersion: '7.0.0' },
      );
      prisma.vehicle.create.mockRejectedValue(p2002Error);

      await expect(service.receive(purchaseId)).rejects.toThrow(
        new ConflictException({
          code: 'VEHICLE_PURCHASE_VIN_IN_STOCK',
          message: 'VIN is already in dealer stock',
        }),
      );
    });

    it('rethrows unexpected non-P2002 errors during vehicle creation', async () => {
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.findFirst.mockResolvedValue(defaultDraftPurchase);
      prisma.vehicle.findFirst.mockResolvedValue(null);
      prisma.vehicle.create.mockRejectedValue(
        new Error('Database disk failure'),
      );

      await expect(service.receive(purchaseId)).rejects.toThrow(
        'Database disk failure',
      );
    });

    it('throws ConflictException if linking vehicle to purchase fails (count 0)', async () => {
      prisma.vehiclePurchase.updateMany
        .mockResolvedValueOnce({ count: 1 }) // guarded draft check
        .mockResolvedValueOnce({ count: 0 }); // link purchase failure
      prisma.vehiclePurchase.findFirst.mockResolvedValue(defaultDraftPurchase);
      prisma.vehicle.findFirst.mockResolvedValue(null);
      prisma.vehicle.create.mockResolvedValue({
        id: vehicleId,
        vin: 'VF1ABC12345678901',
      });

      await expect(service.receive(purchaseId)).rejects.toThrow(
        new ConflictException({
          code: 'VEHICLE_PURCHASE_CHANGED',
          message: 'Vehicle purchase changed while receiving; please retry',
        }),
      );
    });

    it('throws NotFoundException if received purchase cannot be re-fetched after link', async () => {
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.findFirst
        .mockResolvedValueOnce(defaultDraftPurchase)
        .mockResolvedValueOnce(null);
      prisma.vehicle.findFirst.mockResolvedValue(null);
      prisma.vehicle.create.mockResolvedValue({
        id: vehicleId,
        vin: 'VF1ABC12345678901',
      });

      await expect(service.receive(purchaseId)).rejects.toThrow(
        new NotFoundException({
          code: 'VEHICLE_PURCHASE_NOT_FOUND',
          message: `Vehicle purchase ${purchaseId} not found`,
        }),
      );
    });
  });

  describe('cancel', () => {
    it('throws ConflictException when cancelling non-draft purchase', async () => {
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.cancel(purchaseId)).rejects.toThrow(
        new ConflictException({
          code: 'VEHICLE_PURCHASE_CANCEL_NOT_DRAFT',
          message: 'Only DRAFT purchases can be cancelled',
        }),
      );
    });

    it('cancels draft purchase and returns purchase record', async () => {
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });
      prisma.vehiclePurchase.findFirst.mockResolvedValue({
        id: purchaseId,
        status: VehiclePurchaseStatus.CANCELLED,
      });

      const result = await service.cancel(purchaseId);

      expect(prisma.vehiclePurchase.updateMany).toHaveBeenCalledWith({
        where: {
          id: purchaseId,
          tenant_id: tenantId,
          site_id: 'site-1',
          status: VehiclePurchaseStatus.DRAFT,
        },
        data: { status: VehiclePurchaseStatus.CANCELLED },
      });
      expect(result.status).toBe(VehiclePurchaseStatus.CANCELLED);
    });
  });

  describe('remove', () => {
    it('throws NotFoundException if purchase does not exist', async () => {
      prisma.vehiclePurchase.findFirst.mockResolvedValue(null);

      await expect(service.remove(purchaseId)).rejects.toThrow(
        new NotFoundException({
          code: 'VEHICLE_PURCHASE_NOT_FOUND',
          message: `Vehicle purchase ${purchaseId} not found`,
        }),
      );
    });

    it('throws ConflictException if purchase is not in DRAFT status', async () => {
      prisma.vehiclePurchase.findFirst.mockResolvedValue({
        id: purchaseId,
        status: VehiclePurchaseStatus.RECEIVED,
      });

      await expect(service.remove(purchaseId)).rejects.toThrow(
        new ConflictException({
          code: 'VEHICLE_PURCHASE_DELETE_NOT_DRAFT',
          message: 'Only DRAFT purchases can be deleted',
        }),
      );
    });

    it('throws ConflictException if vehicle ledger entries exist for purchase', async () => {
      prisma.vehiclePurchase.findFirst.mockResolvedValue({
        id: purchaseId,
        status: VehiclePurchaseStatus.DRAFT,
      });
      prisma.vehicleLedgerEntry.count.mockResolvedValue(1);

      await expect(service.remove(purchaseId)).rejects.toThrow(
        new ConflictException({
          code: 'VEHICLE_PURCHASE_HAS_LEDGER_ENTRIES',
          message:
            'Vehicle purchase cannot be deleted because ledger entries exist',
        }),
      );
    });

    it('deletes draft purchase successfully when no ledger entries exist', async () => {
      prisma.vehiclePurchase.findFirst.mockResolvedValue({
        id: purchaseId,
        status: VehiclePurchaseStatus.DRAFT,
      });
      prisma.vehicleLedgerEntry.count.mockResolvedValue(0);
      prisma.vehiclePurchase.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.remove(purchaseId);

      expect(prisma.vehiclePurchase.deleteMany).toHaveBeenCalledWith({
        where: {
          id: purchaseId,
          tenant_id: tenantId,
          status: VehiclePurchaseStatus.DRAFT,
        },
      });
      expect(result).toEqual({ id: purchaseId });
    });
  });

  describe('updateDraft (retargeting)', () => {
    it('retargets vehicle purchase when in DRAFT and caller has target site membership and lot belongs to target site', async () => {
      prisma.vehiclePurchase.findFirst.mockResolvedValue({
        id: purchaseId,
        site_id: 'site-1',
        status: VehiclePurchaseStatus.DRAFT,
        seller_type: VehiclePurchaseSellerType.VENDOR,
        vendor_id: 'vendor-1',
        updatedAt: new Date(),
      });
      prisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      prisma.storageLocation.findFirst.mockResolvedValue({
        id: 'loc-2',
        site_id: 'site-2',
        type: 'vehicle_lot',
      });
      prisma.user.findUnique.mockResolvedValue({ id: 'user-1' });
      prisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      prisma.siteMembership.findFirst.mockResolvedValue({ id: 'sm-2' });
      prisma.$queryRaw.mockResolvedValue([
        { id: 'site-1', is_active: true },
        { id: 'site-2', is_active: true },
      ]);
      prisma.vehiclePurchase.updateMany.mockResolvedValue({ count: 1 });

      await service.updateDraft(purchaseId, {
        siteId: 'site-2',
        expectedSiteId: 'site-1',
        location_id: 'loc-2',
      });

      expect(prisma.vehiclePurchase.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: purchaseId,
            tenant_id: tenantId,
            site_id: 'site-1',
            status: VehiclePurchaseStatus.DRAFT,
          }),
          data: expect.objectContaining({
            site_id: 'site-2',
            location_id: 'loc-2',
          }),
        }),
      );
    });

    it('rejects retargeting if destination lot does not belong to target site with 422', async () => {
      prisma.vehiclePurchase.findFirst.mockResolvedValue({
        id: purchaseId,
        site_id: 'site-1',
        status: VehiclePurchaseStatus.DRAFT,
        seller_type: VehiclePurchaseSellerType.VENDOR,
        vendor_id: 'vendor-1',
        updatedAt: new Date(),
      });
      prisma.user.findUnique.mockResolvedValue({ id: 'user-1' });
      prisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      prisma.siteMembership.findFirst.mockResolvedValue({ id: 'sm-2' });
      prisma.storageLocation.findFirst.mockResolvedValue({
        id: 'loc-1',
        site_id: 'site-1', // belongs to source site!
        type: 'vehicle_lot',
      });

      await expect(
        service.updateDraft(purchaseId, {
          siteId: 'site-2',
          location_id: 'loc-1',
        }),
      ).rejects.toThrow('Destination lot must belong to target site');
    });

    it('rejects retargeting if caller lacks target site membership with 422', async () => {
      prisma.vehiclePurchase.findFirst.mockResolvedValue({
        id: purchaseId,
        site_id: 'site-1',
        status: VehiclePurchaseStatus.DRAFT,
        seller_type: VehiclePurchaseSellerType.VENDOR,
        vendor_id: 'vendor-1',
        updatedAt: new Date(),
      });
      prisma.user.findUnique.mockResolvedValue({ id: 'user-1' });
      prisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      prisma.siteMembership.findFirst.mockResolvedValue(null);

      await expect(
        service.updateDraft(purchaseId, {
          siteId: 'site-2',
        }),
      ).rejects.toThrow('Active site membership required on target site');
    });

    it('rejects retargeting with 409 if expectedSiteId does not match current site', async () => {
      prisma.vehiclePurchase.findFirst.mockResolvedValue({
        id: purchaseId,
        site_id: 'site-1',
        status: VehiclePurchaseStatus.DRAFT,
        seller_type: VehiclePurchaseSellerType.VENDOR,
        vendor_id: 'vendor-1',
        updatedAt: new Date(),
      });

      await expect(
        service.updateDraft(purchaseId, {
          siteId: 'site-2',
          expectedSiteId: 'stale-site',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });
});
