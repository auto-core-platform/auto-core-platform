import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  LocationType,
  Prisma,
  VehicleInventoryRole,
  VehiclePurchaseSellerType,
  VehiclePurchaseTaxBasis,
  VehiclePurchaseStatus,
  VehicleStockStatus,
  VehicleTaxScheme,
} from '@prisma/client';
import { VEHICLE_IDENTITY_RESET } from '../vehicle/vehicle-identity.util.js';
import {
  ACTIVE_STOCK_STATUSES,
  assertCanDeletePurchase,
  assertDraftUpdatePreconditions,
  assertSeller,
  assertVinNotInStock,
  findStockVehicleIdByVin,
  assertValidCreateLocation,
  buildLotStockPayload,
  buildVehiclePurchaseCreateData,
  createNewStockVehicleHelper,
  formatPurchaseNumber,
  linkPurchaseToVehicleHelper,
  prepareDraftUpdateData,
  resolveSellerValidationTarget,
  updateExistingStockVehicleHelper,
  assertStockDataOverwriteConfirmed,
  validateRetargetingLot,
} from './vehicle-purchase.helpers.js';
import { createGlobalValidationPipe } from '../common/validation.pipe.js';
import { PatchVehiclePurchaseDto } from './dto/patch-vehicle-purchase.dto.js';

describe('vehicle-purchase.helpers', () => {
  describe('ACTIVE_STOCK_STATUSES', () => {
    it('contains all active stock statuses', () => {
      expect(ACTIVE_STOCK_STATUSES).toEqual([
        VehicleStockStatus.ON_ORDER,
        VehicleStockStatus.IN_STOCK,
        VehicleStockStatus.RESERVED,
        VehicleStockStatus.IN_PREP,
      ]);
    });
  });

  describe('prepareDraftUpdateData', () => {
    it('maps all defined fields correctly and converts purchase_price to Decimal', () => {
      const data = prepareDraftUpdateData({
        seller_type: VehiclePurchaseSellerType.VENDOR,
        vendor_id: 'vend-1',
        vin: '  1g1jc5444r7252367  ',
        make: 'Chevrolet',
        model: 'Cavalier',
        year: 1994,
        purchase_price: 1500,
      });

      expect(data.seller_type).toBe(VehiclePurchaseSellerType.VENDOR);
      expect(data.vendor_id).toBe('vend-1');
      expect(data.vin).toBe('1G1JC5444R7252367');
      expect(data.make).toBe('Chevrolet');
      expect(data.model).toBe('Cavalier');
      expect(data.year).toBe(1994);
      expect(data.purchase_price).toEqual(new Prisma.Decimal(1500));
    });

    it('sets vendor_id to null when seller_type is CUSTOMER and vendor_id not provided', () => {
      const data = prepareDraftUpdateData({
        seller_type: VehiclePurchaseSellerType.CUSTOMER,
        customer_id: 'cust-1',
      });

      expect(data.vendor_id).toBeNull();
      expect(data.customer_id).toBe('cust-1');
    });

    it('sets customer_id to null when seller_type is VENDOR and customer_id not provided', () => {
      const data = prepareDraftUpdateData({
        seller_type: VehiclePurchaseSellerType.VENDOR,
        vendor_id: 'vend-1',
      });

      expect(data.customer_id).toBeNull();
      expect(data.vendor_id).toBe('vend-1');
    });

    it('canonicalizes blank VIN to null', () => {
      const data = prepareDraftUpdateData({
        vin: '   ',
      });

      expect(data.vin).toBeNull();
    });

    it('clears optional vehicle details sent as null', () => {
      const cleared = {
        plate: null,
        color: null,
        mileage: null,
        key_number: null,
        registration_certificate_no: null,
        first_registration_date: null,
        fuel_type: null,
        power_kw: null,
      };

      expect(prepareDraftUpdateData(cleared)).toMatchObject(cleared);
    });

    it('keeps those nulls through request validation', async () => {
      const body = {
        plate: null,
        mileage: null,
        first_registration_date: null,
        power_kw: null,
      };

      const dto: unknown = await createGlobalValidationPipe().transform(body, {
        type: 'body',
        metatype: PatchVehiclePurchaseDto,
      });

      expect(dto).toMatchObject(body);
    });

    it('leaves undefined fields as undefined', () => {
      const data = prepareDraftUpdateData({});

      expect(data.seller_type).toBeUndefined();
      expect(data.vendor_id).toBeUndefined();
      expect(data.customer_id).toBeUndefined();
      expect(data.vin).toBeUndefined();
      expect(data.purchase_price).toBeUndefined();
      expect(data.first_registration_date).toBeUndefined();
    });
  });

  describe('resolveSellerValidationTarget', () => {
    it('uses existing seller when dto seller is not specified', () => {
      const result = resolveSellerValidationTarget(
        { vendor_id: 'vend-2' },
        {
          seller_type: VehiclePurchaseSellerType.VENDOR,
          vendor_id: 'vend-1',
          customer_id: null,
        },
      );

      expect(result.seller_type).toBe(VehiclePurchaseSellerType.VENDOR);
      expect(result.vendor_id).toBe('vend-2');
      expect(result.customer_id).toBeUndefined();
    });

    it('preserves existing vendor_id if not in dto', () => {
      const result = resolveSellerValidationTarget(
        {},
        {
          seller_type: VehiclePurchaseSellerType.VENDOR,
          vendor_id: 'vend-1',
          customer_id: null,
        },
      );

      expect(result.seller_type).toBe(VehiclePurchaseSellerType.VENDOR);
      expect(result.vendor_id).toBe('vend-1');
    });

    it('uses new seller_type if provided in dto', () => {
      const result = resolveSellerValidationTarget(
        {
          seller_type: VehiclePurchaseSellerType.CUSTOMER,
          customer_id: 'cust-1',
        },
        {
          seller_type: VehiclePurchaseSellerType.VENDOR,
          vendor_id: 'vend-1',
          customer_id: null,
        },
      );

      expect(result.seller_type).toBe(VehiclePurchaseSellerType.CUSTOMER);
      expect(result.customer_id).toBe('cust-1');
    });
  });

  describe('buildLotStockPayload', () => {
    const basePurchase = {
      make: 'Toyota',
      model: 'Corolla',
      year: 2020,
      engine_code: '1ZR',
      plate: 'AA-123-BB',
      color: 'Silver',
      mileage: 50000,
      key_number: 'K-99',
      registration_certificate_no: 'RC-1234',
      location_id: 'loc-1',
      site_id: 'site-1',
      purchase_price: new Prisma.Decimal('10000.00'),
      received_at: new Date('2026-10-01T00:00:00Z'),
      inventory_role: VehicleInventoryRole.USED,
      tax_basis: VehiclePurchaseTaxBasis.DEALER_MARGIN,
    };

    it('AUT-3642: a retired car received by VIN is active again', () => {
      const retired = {
        plate: 'AA-123-BB',
        decommissioned_at: new Date('2026-05-01T00:00:00Z'),
        decommission_reason: 'SOLD',
      };

      expect({
        ...retired,
        ...buildLotStockPayload(basePurchase, retired),
      }).toMatchObject({
        stock_status: VehicleStockStatus.IN_STOCK,
        decommissioned_at: null,
        decommission_reason: null,
      });
    });

    it('constructs stock data for new vehicle', () => {
      const stockData = buildLotStockPayload(basePurchase, null);

      // The owner is cleared through the party writer, never in the stock data.
      expect(stockData).not.toHaveProperty('customer_id');

      expect(stockData).toMatchObject({
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
        plate: 'AA-123-BB',
        plate_normalized: 'AA123BB',
        inventory_role: VehicleInventoryRole.USED,
        stock_status: VehicleStockStatus.IN_STOCK,
        tax_scheme: VehicleTaxScheme.MARGIN,
        stock_received_at: basePurchase.received_at,
        stock_cost_basis: basePurchase.purchase_price,
      });
      expect(stockData).not.toHaveProperty('identity_resolution_generation');
    });

    it('AUT-3579: shown VAT and new or demo cars become standard-VAT stock', () => {
      expect(
        buildLotStockPayload(
          { ...basePurchase, tax_basis: VehiclePurchaseTaxBasis.VAT_SHOWN },
          null,
        ),
      ).toMatchObject({ tax_scheme: VehicleTaxScheme.STANDARD });
      expect(
        buildLotStockPayload(
          { ...basePurchase, inventory_role: VehicleInventoryRole.DEMO },
          null,
        ),
      ).toMatchObject({
        inventory_role: VehicleInventoryRole.DEMO,
        tax_scheme: VehicleTaxScheme.STANDARD,
      });
    });

    it('hands first registration, fuel and power to the vehicle on receipt', () => {
      const firstRegistration = new Date('2019-03-15T00:00:00.000Z');
      const stockData = buildLotStockPayload(
        {
          ...basePurchase,
          first_registration_date: firstRegistration,
          fuel_type: 'Diesel',
          power_kw: 110,
        },
        null,
      );

      expect(stockData).toMatchObject({
        first_registration_date: firstRegistration,
        fuel_type: 'Diesel',
        power_kw: 110,
      });
    });

    it('never clears the vehicle registration data when the purchase has none', () => {
      const stockData = buildLotStockPayload(basePurchase, null);

      expect(stockData).not.toHaveProperty('first_registration_date');
      expect(stockData).not.toHaveProperty('fuel_type');
      expect(stockData).not.toHaveProperty('power_kw');
    });

    it('re-derives plate_normalized for a reused vehicle with another plate', () => {
      const stockData = buildLotStockPayload(
        { ...basePurchase, plate: 'x 9.9' },
        { plate: 'OLD-PLATE' },
      );

      expect(stockData).toMatchObject({
        plate: 'X 9.9',
        plate_normalized: 'X99',
      });
    });

    it('does not reset identity if plate matches existing normalized plate', () => {
      const stockData = buildLotStockPayload(basePurchase, {
        plate: ' aa-123-bb ',
      });

      expect(stockData).not.toHaveProperty('identity_resolution_generation');
      expect(stockData).not.toHaveProperty('identity_resolution_token');
    });

    it('resets identity fields when plate changes on reused vehicle', () => {
      const stockData = buildLotStockPayload(basePurchase, {
        plate: 'OLD-PLATE',
      });

      expect(stockData).toMatchObject({
        ...VEHICLE_IDENTITY_RESET,
        identity_resolution_token: null,
      });
    });
  });

  describe('assertSeller', () => {
    it('passes for valid vendor seller with vendor_id', () => {
      expect(() =>
        assertSeller({
          seller_type: VehiclePurchaseSellerType.VENDOR,
          vendor_id: 'vend-1',
        }),
      ).not.toThrow();
    });

    it('throws BadRequestException for vendor seller missing vendor_id', () => {
      expect(() =>
        assertSeller({
          seller_type: VehiclePurchaseSellerType.VENDOR,
        }),
      ).toThrow(BadRequestException);
    });

    it('passes for valid customer seller with customer_id', () => {
      expect(() =>
        assertSeller({
          seller_type: VehiclePurchaseSellerType.CUSTOMER,
          customer_id: 'cust-1',
        }),
      ).not.toThrow();
    });

    it('throws BadRequestException for customer seller missing customer_id', () => {
      expect(() =>
        assertSeller({
          seller_type: VehiclePurchaseSellerType.CUSTOMER,
        }),
      ).toThrow(BadRequestException);
    });
  });

  describe('validateRetargetingLot', () => {
    it('passes when location belongs to target site and is a vehicle lot', () => {
      expect(() =>
        validateRetargetingLot(
          { site_id: 'site-target', type: LocationType.vehicle_lot },
          'site-target',
        ),
      ).not.toThrow();
    });

    it('throws UnprocessableEntityException when location is null', () => {
      expect(() => validateRetargetingLot(null, 'site-target')).toThrow(
        UnprocessableEntityException,
      );
    });

    it('throws UnprocessableEntityException when site_id does not match target', () => {
      expect(() =>
        validateRetargetingLot(
          { site_id: 'site-other', type: LocationType.vehicle_lot },
          'site-target',
        ),
      ).toThrow(UnprocessableEntityException);
    });

    it('throws UnprocessableEntityException when location is not vehicle_lot', () => {
      expect(() =>
        validateRetargetingLot(
          { site_id: 'site-target', type: LocationType.shelf },
          'site-target',
        ),
      ).toThrow(UnprocessableEntityException);
    });
  });

  describe('assertDraftUpdatePreconditions', () => {
    it('passes when in DRAFT and site matches', () => {
      expect(() =>
        assertDraftUpdatePreconditions(
          { status: VehiclePurchaseStatus.DRAFT, site_id: 'site-1' },
          { expectedSiteId: 'site-1' },
          false,
        ),
      ).not.toThrow();
    });

    it('throws ConflictException when not in DRAFT and not retargeting', () => {
      expect(() =>
        assertDraftUpdatePreconditions(
          { status: VehiclePurchaseStatus.RECEIVED, site_id: 'site-1' },
          {},
          false,
        ),
      ).toThrow(ConflictException);
    });

    it('throws UnprocessableEntityException when retargeting while not in DRAFT', () => {
      expect(() =>
        assertDraftUpdatePreconditions(
          { status: VehiclePurchaseStatus.RECEIVED, site_id: 'site-1' },
          {},
          true,
        ),
      ).toThrow(UnprocessableEntityException);
    });

    it('throws ConflictException when expectedSiteId differs from purchase site_id', () => {
      expect(() =>
        assertDraftUpdatePreconditions(
          { status: VehiclePurchaseStatus.DRAFT, site_id: 'site-1' },
          { expectedSiteId: 'site-2' },
          false,
        ),
      ).toThrow(ConflictException);
    });
  });

  describe('linkPurchaseToVehicleHelper', () => {
    it('throws ConflictException when updateMany affects 0 rows', async () => {
      const tx = {
        vehiclePurchase: {
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      } as any;

      await expect(
        linkPurchaseToVehicleHelper({
          tx,
          tenantId: 't1',
          siteId: 's1',
          purchaseId: 'p1',
          vehicleId: 'v1',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('returns linked purchase on success', async () => {
      const tx = {
        vehiclePurchase: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findFirst: vi
            .fn()
            .mockResolvedValue({ id: 'p1', vehicle_id: 'v1' }),
        },
      } as any;

      const result = await linkPurchaseToVehicleHelper({
        tx,
        tenantId: 't1',
        siteId: 's1',
        purchaseId: 'p1',
        vehicleId: 'v1',
      });
      expect(result).toEqual({ id: 'p1', vehicle_id: 'v1' });
    });
  });

  /** A known vehicle without owner, parties or open orders. */
  function noWarnings() {
    return {
      vehicleParty: { findMany: vi.fn().mockResolvedValue([]) },
      workshopOrder: { findMany: vi.fn().mockResolvedValue([]) },
    };
  }

  describe('updateExistingStockVehicleHelper', () => {
    it('throws ConflictException when updateMany returns count 0', async () => {
      const tx = {
        ...noWarnings(),
        brand: { findFirst: vi.fn().mockResolvedValue(null) },
        vehicleMakeAlias: { findFirst: vi.fn().mockResolvedValue(null) },
        vehicle: {
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      } as any;

      await expect(
        updateExistingStockVehicleHelper({
          tx,
          tenantId: 't1',
          existing: {
            id: 'veh-1',
            make: 'Toyota',
            model: 'Corolla',
            year: 2020,
            plate: 'AA-123',
            identity_resolution_generation: null,
            identity_resolution_token: null,
          },
          purchase: {
            make: 'Toyota',
            model: 'Corolla',
            year: 2020,
            plate: 'AA-123',
          } as any,
          vin: 'VIN123',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('updateExistingStockVehicleHelper overwrite guard', () => {
    const existing = {
      id: 'veh-1',
      make: 'Volkswagen',
      model: 'Golf VII',
      year: 2018,
      plate: 'AA-123',
      identity_resolution_generation: null,
      identity_resolution_token: null,
    };
    const purchase = {
      make: 'Volkswagen',
      model: 'Golf VII',
      year: 2026,
      plate: 'AA-123',
    } as any;

    it('rejects a differing year without the explicit flag and writes nothing', async () => {
      const tx = {
        ...noWarnings(),
        vehicle: { updateMany: vi.fn() },
      } as any;

      await expect(
        updateExistingStockVehicleHelper({
          tx,
          tenantId: 't1',
          existing,
          purchase,
          vin: 'VIN123',
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'VEHICLE_PURCHASE_STOCK_DATA_DIFFERS',
          currentYear: '2018',
          newYear: '2026',
        },
      });
      expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ['year', { year: 2019 }],
      ['make', { make: 'Audi' }],
      ['model', { model: 'Passat' }],
    ])('rejects a differing %s without the flag', (_field, change) => {
      expect(() =>
        assertStockDataOverwriteConfirmed(
          existing,
          { ...purchase, year: 2018, ...change },
          false,
        ),
      ).toThrow(ConflictException);
    });

    it('accepts identical data (case-insensitive) without the flag', () => {
      expect(() =>
        assertStockDataOverwriteConfirmed(
          existing,
          { ...purchase, year: 2018, make: 'volkswagen ' },
          undefined,
        ),
      ).not.toThrow();
    });

    it('overwrites with the flag, scoped by tenant_id', async () => {
      const tx = {
        brand: { findFirst: vi.fn().mockResolvedValue(null) },
        vehicleMakeAlias: { findFirst: vi.fn().mockResolvedValue(null) },
        vehicle: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      } as any;

      await expect(
        updateExistingStockVehicleHelper({
          tx,
          tenantId: 't1',
          existing,
          purchase,
          vin: 'VIN123',
          confirmStockDataOverwrite: true,
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'VEHICLE_PURCHASE_VIN_IN_STOCK',
          vehicleId: existing.id,
        },
      });
      expect(tx.vehicle.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: 't1' }),
          data: expect.objectContaining({ year: 2026 }),
        }),
      );
    });
  });

  describe('updateExistingStockVehicleHelper make brand (AUT-2148)', () => {
    it('re-resolves make_brand_id from the purchase make', async () => {
      const tx = {
        brand: { findFirst: vi.fn().mockResolvedValue({ id: 9 }) },
        vehicleMakeAlias: { findFirst: vi.fn().mockResolvedValue(null) },
        vehicle: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      } as any;

      await expect(
        updateExistingStockVehicleHelper({
          tx,
          tenantId: 't1',
          existing: {
            id: 'veh-1',
            make: 'VW',
            model: 'Golf',
            year: 2018,
            plate: 'AA-123',
          } as any,
          purchase: {
            make: 'Cupra',
            model: 'Born',
            year: 2018,
            plate: 'AA-123',
          } as any,
          vin: 'VIN123',
          confirmStockDataOverwrite: true,
        }),
      ).rejects.toBeDefined();
      expect(tx.vehicle.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ make: 'Cupra', make_brand_id: 9 }),
        }),
      );
    });
  });

  describe('createNewStockVehicleHelper', () => {
    it('maps a P2002 race to the VIN-in-stock code without querying the aborted transaction', async () => {
      const tx = {
        brand: { findFirst: vi.fn().mockResolvedValue(null) },
        vehicleMakeAlias: { findFirst: vi.fn().mockResolvedValue(null) },
        vehicle: {
          create: vi.fn().mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError('duplicate', {
              code: 'P2002',
              clientVersion: '7.0.0',
            }),
          ),
          findFirst: vi.fn(),
        },
      } as any;

      await expect(
        createNewStockVehicleHelper(tx, 't1', { make: 'VW' } as any, 'VIN123'),
      ).rejects.toMatchObject({
        response: { code: 'VEHICLE_PURCHASE_VIN_IN_STOCK' },
      });
      expect(tx.vehicle.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('findStockVehicleIdByVin / assertVinNotInStock', () => {
    const clientWith = (found: { id: string } | null) =>
      ({
        vehicle: { findFirst: vi.fn().mockResolvedValue(found) },
      }) as unknown as Parameters<typeof findStockVehicleIdByVin>[0];

    it('looks up the normalized (upper-cased) VIN, scoped by tenant_id and active stock', async () => {
      const client = clientWith({ id: 'veh-1' });

      await expect(
        findStockVehicleIdByVin(client, 't1', ' zfa31200000ua0203 '),
      ).resolves.toBe('veh-1');
      expect(client.vehicle.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 't1',
            vin: 'ZFA31200000UA0203',
            stock_status: { in: ACTIVE_STOCK_STATUSES },
          }),
        }),
      );
    });

    it('returns null without a query for an empty VIN', async () => {
      const client = clientWith(null);

      await expect(findStockVehicleIdByVin(client, 't1', '  ')).resolves.toBe(
        null,
      );
      expect(client.vehicle.findFirst).not.toHaveBeenCalled();
    });

    it('returns null when the VIN is not in active stock', async () => {
      await expect(
        findStockVehicleIdByVin(clientWith(null), 't1', 'VIN123'),
      ).resolves.toBe(null);
    });

    it('throws VEHICLE_PURCHASE_VIN_IN_STOCK with the vehicle id', async () => {
      await expect(
        assertVinNotInStock(clientWith({ id: 'veh-1' }), 't1', 'VIN123'),
      ).rejects.toMatchObject({
        response: {
          code: 'VEHICLE_PURCHASE_VIN_IN_STOCK',
          vehicleId: 'veh-1',
        },
      });
    });

    it('passes when the VIN is free', async () => {
      await expect(
        assertVinNotInStock(clientWith(null), 't1', 'VIN123'),
      ).resolves.toBeUndefined();
    });
  });

  describe('buildVehiclePurchaseCreateData', () => {
    it('constructs prisma create input for vendor seller', () => {
      const data = buildVehiclePurchaseCreateData('t1', 's1', 'VP-2026-0001', {
        seller_type: VehiclePurchaseSellerType.VENDOR,
        vendor_id: 'v1',
        vin: '12345678901234567',
        make: 'VW',
        model: 'Golf',
        year: 2021,
        purchase_price: 15000,
      });
      expect(data.tenant_id).toBe('t1');
      expect(data.site_id).toBe('s1');
      expect(data.purchase_number).toBe('VP-2026-0001');
      expect(data.vendor_id).toBe('v1');
      expect(data.customer_id).toBeNull();
      expect(data.make).toBe('VW');
    });

    it('stores first registration, fuel and power from the purchase form', () => {
      const data = buildVehiclePurchaseCreateData('t1', 's1', 'VP-2026-0003', {
        seller_type: VehiclePurchaseSellerType.VENDOR,
        vendor_id: 'v1',
        vin: '12345678901234567',
        make: 'VW',
        model: 'Golf',
        year: 2019,
        purchase_price: 15000,
        first_registration_date: '2019-03-15',
        fuel_type: 'Diesel',
        power_kw: 110,
      });
      expect(data.first_registration_date).toEqual(
        new Date('2019-03-15T00:00:00.000Z'),
      );
      expect(data.fuel_type).toBe('Diesel');
      expect(data.power_kw).toBe(110);
    });

    it('constructs prisma create input for customer seller', () => {
      const data = buildVehiclePurchaseCreateData('t1', 's1', 'VP-2026-0002', {
        seller_type: VehiclePurchaseSellerType.CUSTOMER,
        customer_id: 'c1',
        vin: '12345678901234567',
        make: 'BMW',
        model: 'X5',
        year: 2022,
        purchase_price: 25000,
      });
      expect(data.vendor_id).toBeNull();
      expect(data.customer_id).toBe('c1');
    });
  });

  describe('assertValidCreateLocation', () => {
    it('passes when location is vehicle_lot on the active site', () => {
      expect(() =>
        assertValidCreateLocation(
          { site_id: 's1', type: LocationType.vehicle_lot },
          's1',
        ),
      ).not.toThrow();
    });

    it('throws UnprocessableEntityException when location is null or mismatch', () => {
      expect(() => assertValidCreateLocation(null, 's1')).toThrow(
        UnprocessableEntityException,
      );
      expect(() =>
        assertValidCreateLocation(
          { site_id: 's2', type: LocationType.vehicle_lot },
          's1',
        ),
      ).toThrow(UnprocessableEntityException);
      expect(() =>
        assertValidCreateLocation(
          { site_id: 's1', type: LocationType.shelf },
          's1',
        ),
      ).toThrow(UnprocessableEntityException);
    });
  });

  describe('assertCanDeletePurchase', () => {
    it('passes for draft purchase with 0 ledger entries', () => {
      expect(() =>
        assertCanDeletePurchase(
          { status: VehiclePurchaseStatus.DRAFT },
          0,
          'p1',
        ),
      ).not.toThrow();
    });

    it('throws NotFoundException when purchase is null', () => {
      expect(() => assertCanDeletePurchase(null, 0, 'p1')).toThrow('not found');
    });

    it('throws ConflictException when purchase is not DRAFT', () => {
      expect(() =>
        assertCanDeletePurchase(
          { status: VehiclePurchaseStatus.RECEIVED },
          0,
          'p1',
        ),
      ).toThrow('Only DRAFT purchases can be deleted');
    });

    it('throws ConflictException when ledger entries exist', () => {
      expect(() =>
        assertCanDeletePurchase(
          { status: VehiclePurchaseStatus.DRAFT },
          2,
          'p1',
        ),
      ).toThrow('ledger entries exist');
    });
  });

  describe('formatPurchaseNumber', () => {
    it('formats sequential number padded with zeros', () => {
      expect(formatPurchaseNumber('VP-2026-', 1)).toBe('VP-2026-0000');
      expect(formatPurchaseNumber('VP-2026-', 2)).toBe('VP-2026-0001');
    });
  });
});
