import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  VEHICLE_IDENTITY_PROVIDER,
  type VehicleIdentityProvider,
} from './vehicle-identity.provider.js';
import { VehicleIdentityService } from './vehicle-identity.service.js';
import { createIdentityInputFingerprint } from './vehicle-identity.util.js';

const EMPTY_FIELDS = {
  make: '',
  model: '',
  year: 0,
  engine_code: null,
  fuel_type: null,
  power_kw: null,
  hsn: null,
  tsn: null,
  make_brand_id: null,
};

const OCTAVIA = {
  make: 'Skoda',
  model: 'Octavia',
  year: 2004,
  engine_code: 'BKD',
  fuel_type: 'DIESEL',
  power_kw: 103,
  hsn: '8004',
  tsn: 'ABC',
  make_brand_id: 7,
};

describe('VehicleIdentityService', () => {
  const tenantId = 'tenant-1';
  const vehicleId = 'vehicle-1';
  let service: VehicleIdentityService;
  let prisma: {
    $transaction: jest.Mock;
    vehicle: {
      findFirst: jest.Mock;
      updateMany: jest.Mock;
    };
    customer: { findFirst: jest.Mock };
    vehicleMakeAlias: { findFirst: jest.Mock; findMany: jest.Mock };
    brand: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      updateMany: jest.Mock;
      create: jest.Mock;
      upsert: jest.Mock;
    };
    catalogOemConcern: { findFirst: jest.Mock };
    catalogOemConcernMake: { findFirst: jest.Mock };
  };
  let tenantContext: { getTenantId: jest.Mock };
  let provider: jest.Mocked<VehicleIdentityProvider>;

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(),
      vehicle: {
        findFirst: jest.fn(),
        updateMany: jest.fn(),
      },
      customer: { findFirst: jest.fn() },
      vehicleMakeAlias: { findFirst: jest.fn(), findMany: jest.fn() },
      brand: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
        upsert: jest.fn(),
      },
      catalogOemConcern: { findFirst: jest.fn() },
      catalogOemConcernMake: { findFirst: jest.fn() },
    };
    prisma.vehicleMakeAlias.findMany.mockResolvedValue([]);
    prisma.brand.findMany.mockResolvedValue([]);
    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof prisma) => Promise<unknown>) =>
        callback(prisma),
    );
    tenantContext = { getTenantId: jest.fn().mockResolvedValue(tenantId) };
    provider = {
      resolve: jest.fn(),
      isAvailable: jest.fn().mockReturnValue(true),
    };
    prisma.brand.findMany.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VehicleIdentityService,
        { provide: PrismaService, useValue: prisma },
        { provide: TenantContextService, useValue: tenantContext },
        { provide: VEHICLE_IDENTITY_PROVIDER, useValue: provider },
      ],
    }).compile();

    service = module.get<VehicleIdentityService>(VehicleIdentityService);
  });

  it('does not ask the data provider for a short chassis number (AUT-3647)', async () => {
    prisma.vehicle.findFirst.mockResolvedValue({
      id: vehicleId,
      vin: '8113456',
      plate: null,
    });

    await expect(service.resolveIdentity(vehicleId)).rejects.toThrow(
      'Identity resolution needs a 17-character VIN',
    );
    expect(provider.resolve).not.toHaveBeenCalled();
    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('fills the empty fields of a car without a question (AUT-4745)', async () => {
    const customer = { id: 'customer-1' };
    const updatedVehicle = { id: vehicleId, customer_id: customer.id };
    const stored = {
      ...EMPTY_FIELDS,
      id: vehicleId,
      vin: ' vf1abc12300000000 ',
      plate: ' w-123 ',
      identity_resolution_generation: null,
      identity_resolution_token: null,
    };
    prisma.vehicle.findFirst
      .mockResolvedValueOnce(stored)
      .mockResolvedValueOnce(updatedVehicle);
    prisma.customer.findFirst.mockResolvedValue(customer);
    prisma.vehicleMakeAlias.findFirst.mockResolvedValue({
      brand: { id: 42, name: 'Peugeot' },
    });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
    const provided = {
      make: 'Peugeot',
      model: '208',
      year: 2019,
      engine_code: 'EB2ADTS',
      hsn: '1234',
      tsn: '567',
      fuel_type: 'PETROL',
      power_kw: 96,
    };
    provider.resolve.mockResolvedValue({
      ...provided,
      identity_keys: { vin: 'VF1ABC12300000000' },
    });

    await expect(service.resolveIdentity(vehicleId)).resolves.toEqual({
      ...updatedVehicle,
      customer,
      differences: [],
    });

    expect(provider.resolve).toHaveBeenCalledWith({
      vin: 'VF1ABC12300000000',
      plate: 'W-123',
    });
    expect(prisma.vehicle.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
      where: { ...stored, tenant_id: tenantId },
      data: {
        ...provided,
        make_brand_id: 42,
        identity_keys: { vin: 'VF1ABC12300000000' },
        identity_input_fingerprint: createIdentityInputFingerprint(
          ' vf1abc12300000000 ',
          ' w-123 ',
        ),
        identity_resolved_at: expect.any(Date),
        identity_resolution_generation: expect.any(String),
        identity_resolution_token: null,
      },
    });
    expect(prisma.customer.findFirst).toHaveBeenCalledWith({
      where: { id: customer.id, tenant_id: tenantId },
    });
  });

  it('keeps every filled field and reports old and new value (AUT-4745)', async () => {
    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        ...OCTAVIA,
        id: vehicleId,
        vin: 'TMBABC12300000000',
        plate: null,
      })
      .mockResolvedValueOnce({ id: vehicleId, customer_id: null });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
    provider.resolve.mockResolvedValue({
      make: 'Volkswagen',
      model: 'Sandbox Model',
      year: 2024,
      engine_code: 'bkd',
    });

    const result = await service.resolveIdentity(vehicleId);

    expect(result.differences).toEqual([
      { field: 'make', current: 'Skoda', suggested: 'Volkswagen' },
      { field: 'model', current: 'Octavia', suggested: 'Sandbox Model' },
      { field: 'year', current: 2004, suggested: 2024 },
    ]);
    const [[{ data }]] = prisma.vehicle.updateMany.mock.calls;
    expect(Object.keys(data).sort()).toEqual([
      'identity_input_fingerprint',
      'identity_resolution_generation',
      'identity_resolution_token',
      'identity_resolved_at',
    ]);
    expect(prisma.brand.upsert).not.toHaveBeenCalled();
  });

  it('does not return a customer from another tenant', async () => {
    const foreignCustomerId = 'customer-from-another-tenant';
    const updatedVehicle = {
      id: vehicleId,
      customer_id: foreignCustomerId,
    };

    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: vehicleId,
        vin: ' vf1abc12300000000 ',
        plate: null,
        ...EMPTY_FIELDS,
      })
      .mockResolvedValueOnce(updatedVehicle);
    prisma.vehicleMakeAlias.findFirst.mockResolvedValue({
      brand: { id: 42, name: 'Peugeot' },
    });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
    prisma.customer.findFirst.mockResolvedValue(null);
    provider.resolve.mockResolvedValue({
      make: 'Peugeot',
      model: 'Sandbox Model',
    });

    await expect(service.resolveIdentity(vehicleId)).resolves.toEqual({
      ...updatedVehicle,
      customer: null,
      differences: [],
    });

    expect(prisma.customer.findFirst).toHaveBeenCalledWith({
      where: { id: foreignCustomerId, tenant_id: tenantId },
    });
  });

  it('does not expose identity resolution state in the response', async () => {
    const updatedVehicle = {
      id: vehicleId,
      customer_id: null,
      identity_resolution_generation: 'generation-1',
      identity_resolution_token: null,
    };

    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: vehicleId,
        vin: 'VF1ABC12300000000',
        plate: null,
        ...EMPTY_FIELDS,
      })
      .mockResolvedValueOnce(updatedVehicle);
    prisma.vehicleMakeAlias.findFirst.mockResolvedValue({
      brand: { id: 42, name: 'Peugeot' },
    });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
    provider.resolve.mockResolvedValue({
      make: 'Peugeot',
      model: 'Sandbox Model',
    });

    const result = await service.resolveIdentity(vehicleId);

    expect(result).toEqual({
      id: vehicleId,
      customer_id: null,
      customer: null,
      differences: [],
    });
    expect(result).not.toHaveProperty('identity_resolution_generation');
    expect(result).not.toHaveProperty('identity_resolution_token');
  });

  it('rejects a blank VIN without clearing identity fields or calling the provider', async () => {
    prisma.vehicle.findFirst.mockResolvedValue({
      id: vehicleId,
      vin: '   ',
      plate: ' w-123 ',
    });

    await expect(service.resolveIdentity(vehicleId)).rejects.toThrow(
      BadRequestException,
    );

    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
    expect(provider.resolve).not.toHaveBeenCalled();
  });

  it('refuses the lookup without an available provider and writes nothing (AUT-4745)', async () => {
    prisma.vehicle.findFirst.mockResolvedValue({
      ...OCTAVIA,
      id: vehicleId,
      vin: 'TMBABC12300000000',
      plate: null,
    });
    provider.isAvailable.mockReturnValue(false);

    await expect(service.resolveIdentity(vehicleId)).rejects.toMatchObject({
      response: { code: 'VEHICLE_IDENTITY_PROVIDER_UNAVAILABLE' },
      status: 503,
    });

    expect(provider.resolve).not.toHaveBeenCalled();
    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('writes nothing, also not the brand link, when the provider fails (AUT-4745)', async () => {
    prisma.vehicle.findFirst.mockResolvedValue({
      ...OCTAVIA,
      id: vehicleId,
      vin: ' fail-vehicle-100000 ',
      plate: null,
    });
    provider.resolve.mockRejectedValue(new Error('provider unavailable'));

    await expect(service.resolveIdentity(vehicleId)).rejects.toThrow(
      new BadGatewayException('provider unavailable'),
    );

    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects the provider result when the car changed during the lookup', async () => {
    prisma.vehicle.findFirst.mockResolvedValueOnce({
      ...EMPTY_FIELDS,
      id: vehicleId,
      vin: 'VF1ABC12300000000',
      plate: 'W-123',
    });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 0 });
    prisma.vehicleMakeAlias.findFirst.mockResolvedValue({
      brand: { id: 42, name: 'Peugeot' },
    });
    provider.resolve.mockResolvedValue({ make: 'Peugeot', model: '208' });

    await expect(service.resolveIdentity(vehicleId)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.vehicle.findFirst).toHaveBeenCalledTimes(1);
  });

  it('performs brand resolution and the successful vehicle update in one transaction', async () => {
    const createdBrand = { id: 77, name: 'Unknown Motors GmbH' };
    const transactionPrisma = {
      vehicle: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      vehicleMakeAlias: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      brand: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue(createdBrand),
        upsert: jest.fn().mockResolvedValue(createdBrand),
      },
    };

    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof transactionPrisma) => Promise<unknown>) =>
        callback(transactionPrisma),
    );
    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: vehicleId,
        vin: ' wvwabc12300000000 ',
        plate: null,
        ...EMPTY_FIELDS,
      })
      .mockResolvedValueOnce({ id: vehicleId });
    prisma.vehicleMakeAlias.findFirst.mockResolvedValue(null);
    prisma.brand.findFirst.mockResolvedValue(null);
    prisma.brand.create.mockResolvedValue(createdBrand);
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
    provider.resolve.mockResolvedValue({
      make: 'Unknown Motors GmbH',
      model: 'Sandbox Model',
    });

    await expect(service.resolveIdentity(vehicleId)).resolves.toBeDefined();

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transactionPrisma.vehicleMakeAlias.findFirst).toHaveBeenCalled();
    expect(transactionPrisma.brand.upsert).toHaveBeenCalled();
    expect(transactionPrisma.vehicle.updateMany).toHaveBeenCalled();
    expect(prisma.brand.create).not.toHaveBeenCalled();
    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
    expect(provider.resolve.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.$transaction.mock.invocationCallOrder[0],
    );
  });

  it('creates an unknown provider make as a tenant vehicle-make without resolving an OEM concern', async () => {
    const createdBrand = { id: 77, name: 'Unknown Motors GmbH' };
    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: vehicleId,
        vin: ' wvwabc12300000000 ',
        plate: null,
        ...EMPTY_FIELDS,
      })
      .mockResolvedValueOnce({ id: vehicleId, customer: null });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
    prisma.vehicleMakeAlias.findFirst.mockResolvedValue(null);
    prisma.brand.findFirst.mockResolvedValue(null);
    prisma.brand.create.mockResolvedValue(createdBrand);
    prisma.brand.upsert.mockResolvedValue(createdBrand);
    provider.resolve.mockResolvedValue({
      make: 'Unknown Motors GmbH',
      model: 'Sandbox Model',
      identity_keys: { vin: 'WVWABC12300000000' },
    });

    await expect(service.resolveIdentity(vehicleId)).resolves.toEqual({
      id: vehicleId,
      customer: null,
      differences: [],
    });

    expect(prisma.brand.upsert).toHaveBeenCalledWith({
      where: {
        tenant_id_normalized_name: {
          tenant_id: tenantId,
          normalized_name: 'UNKNOWNMOTORSGMBH',
        },
      },
      update: { isVehicleMake: true },
      create: {
        tenant_id: tenantId,
        name: 'Unknown Motors GmbH',
        normalized_name: 'UNKNOWNMOTORSGMBH',
        isVehicleMake: true,
        isPartManufacturer: false,
      },
      select: { id: true, name: true },
    });
    expect(prisma.catalogOemConcern.findFirst).not.toHaveBeenCalled();
    expect(prisma.catalogOemConcernMake.findFirst).not.toHaveBeenCalled();
  });

  it('reuses a case-variant vehicle make and preserves its part-manufacturer classification', async () => {
    const existingBrand = {
      id: 77,
      name: 'unknown motors gmbh',
      normalized_name: 'UNKNOWNMOTORSGMBH',
      isPartManufacturer: true,
    };
    const transactionPrisma = {
      vehicle: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      vehicleMakeAlias: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      brand: {
        findFirst: jest.fn().mockResolvedValue(existingBrand),
        findMany: jest.fn().mockResolvedValue([existingBrand]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        upsert: jest.fn(),
      },
    };

    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof transactionPrisma) => Promise<unknown>) =>
        callback(transactionPrisma),
    );
    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: vehicleId,
        vin: 'WVWABC12300000000',
        plate: null,
        ...EMPTY_FIELDS,
      })
      .mockResolvedValueOnce({ id: vehicleId, customer_id: null });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
    provider.resolve.mockResolvedValue({
      make: 'Unknown Motors GmbH',
      model: 'Sandbox Model',
    });

    await expect(service.resolveIdentity(vehicleId)).resolves.toEqual({
      id: vehicleId,
      customer_id: null,
      customer: null,
      differences: [],
    });

    expect(transactionPrisma.brand.findFirst).toHaveBeenCalledWith({
      where: {
        tenant_id: tenantId,
        normalized_name: 'UNKNOWNMOTORSGMBH',
      },
      select: {
        id: true,
        name: true,
        normalized_name: true,
        isVehicleMake: true,
        isPartManufacturer: true,
      },
    });
    expect(transactionPrisma.brand.updateMany).toHaveBeenCalledWith({
      where: { id: existingBrand.id, tenant_id: tenantId },
      data: { isVehicleMake: true },
    });
    expect(transactionPrisma.brand.upsert).not.toHaveBeenCalled();
  });

  it('looks up the vehicle by id and the current tenant before doing any work', async () => {
    prisma.vehicle.findFirst.mockResolvedValue(null);

    await expect(service.resolveIdentity(vehicleId)).rejects.toThrow(
      NotFoundException,
    );

    expect(prisma.vehicle.findFirst).toHaveBeenCalledWith({
      where: { id: vehicleId, tenant_id: tenantId },
      select: expect.objectContaining({ id: true, vin: true, plate: true }),
    });
    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
    expect(provider.resolve).not.toHaveBeenCalled();
  });

  it('retries the complete identity transaction when a make upsert loses a duplicate race', async () => {
    const existingBrand = {
      id: 77,
      name: 'Unknown Motors GmbH',
      normalized_name: 'UNKNOWNMOTORSGMBH',
    };
    const firstTransactionPrisma = {
      vehicle: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      vehicleMakeAlias: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      brand: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
        upsert: jest.fn().mockRejectedValue(
          new Prisma.PrismaClientKnownRequestError('duplicate', {
            code: 'P2002',
            clientVersion: '7.9.1',
          }),
        ),
      },
    };
    const secondTransactionPrisma = {
      vehicle: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      vehicleMakeAlias: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      brand: {
        findFirst: jest.fn().mockResolvedValue(existingBrand),
        findMany: jest.fn().mockResolvedValue([existingBrand]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        upsert: jest.fn(),
      },
    };
    prisma.$transaction
      .mockImplementationOnce(
        async (
          callback: (tx: typeof firstTransactionPrisma) => Promise<unknown>,
        ) => callback(firstTransactionPrisma),
      )
      .mockImplementationOnce(
        async (
          callback: (tx: typeof secondTransactionPrisma) => Promise<unknown>,
        ) => callback(secondTransactionPrisma),
      );
    prisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: vehicleId,
        vin: 'WVWABC12300000000',
        plate: null,
        ...EMPTY_FIELDS,
      })
      .mockResolvedValueOnce({ id: vehicleId, customer_id: null });
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
    provider.resolve.mockResolvedValue({
      make: 'unknown motors gmbh',
      model: 'Sandbox Model',
    });

    await expect(service.resolveIdentity(vehicleId)).resolves.toEqual({
      id: vehicleId,
      customer_id: null,
      customer: null,
      differences: [],
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(firstTransactionPrisma.brand.findFirst).toHaveBeenCalled();
    expect(secondTransactionPrisma.brand.findFirst).toHaveBeenCalled();
  });

  describe('lookupByVin', () => {
    const vin = 'WVWZZZ1KZAW000001';

    it('suggests make and year for a valid VIN and writes nothing', async () => {
      provider.resolve.mockResolvedValue({
        make: 'Volkswagen',
        model: 'Golf',
        year: 2019,
      });

      await expect(service.lookupByVin(' wvwzzz1kzaw000001 ')).resolves.toEqual(
        {
          available: true,
          suggestion: { make: 'Volkswagen', year: 2019 },
        },
      );

      expect(provider.resolve).toHaveBeenCalledWith({ vin, plate: null });
      expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
    });

    it.each([undefined, '', 'WVWZZZ1K', 'WVWZZZ1KZAW00000I'])(
      'does not ask the provider about the VIN %s',
      async (value) => {
        await expect(service.lookupByVin(value)).resolves.toEqual({
          available: true,
          suggestion: null,
        });
        expect(provider.resolve).not.toHaveBeenCalled();
      },
    );

    it('reports unavailable without asking the provider', async () => {
      provider.isAvailable.mockReturnValue(false);

      await expect(service.lookupByVin(vin)).resolves.toEqual({
        available: false,
        suggestion: null,
      });
      expect(provider.resolve).not.toHaveBeenCalled();
    });

    it('gives no suggestion when the provider fails', async () => {
      provider.resolve.mockRejectedValue(new Error('down'));

      await expect(service.lookupByVin(vin)).resolves.toEqual({
        available: true,
        suggestion: null,
      });
    });
  });
});
