import { ConflictException } from '@nestjs/common';
import type { RegisterIntakeDto } from './dto/register-intake.dto.js';
import { executeRegisterIntake } from './workshop-intake-vehicle.helpers.js';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';

const GOLF = {
  id: 'v-golf',
  plate: 'W-12345AB',
  make: 'VW',
  model: 'Golf VII',
  customer: {
    id: 'c-max',
    company_name: null,
    first_name: 'Max',
    last_name: 'Mustermann',
  },
};

const dto = (extra: Partial<RegisterIntakeDto> = {}) =>
  asFake<RegisterIntakeDto>({
    vin: 'VWZZZ12345678901',
    plate: 'W-NEU1',
    make: 'Fiat',
    model: 'Panda',
    year: 2026,
    firstName: 'Fritz',
    lastName: 'Fremd',
    email: 'fritz.fremd@example.at',
    ...extra,
  });

function buildPrisma(existing: unknown) {
  const txVehicle = {
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    findFirst: jest
      .fn()
      // resolveIntakeVehicle VIN lookup
      .mockResolvedValueOnce({
        id: 'v-golf',
        plate: 'W-12345AB',
        identity_resolution_generation: null,
        identity_resolution_token: null,
      })
      // archiveLegacyContact reads the legacy contact
      .mockResolvedValueOnce({ customer_id: 'c-max' })
      // final read
      .mockResolvedValue({ id: 'v-golf', plate: 'W-NEU1' }),
  };
  const tx = {
    customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c-new' }) },
    vehicle: txVehicle,
    vehicleParty: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }: { data: object }) => ({
        id: 'p',
        ...data,
      })),
    },
  };
  const prisma = {
    customer: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'c-new' }),
    },
    vehicle: { findFirst: jest.fn().mockResolvedValue(existing) },
    $transaction: jest.fn().mockImplementation((cb) => cb(tx)),
  };
  return { prisma, tx };
}

describe('executeRegisterIntake with an existing VIN', () => {
  it('answers 409 VEHICLE_ALREADY_EXISTS with vehicle and owner, tenant-scoped, and writes nothing', async () => {
    const { prisma, tx } = buildPrisma(GOLF);

    const error = await executeRegisterIntake(
      prisma as never,
      'tenant-1',
      dto(),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'VEHICLE_ALREADY_EXISTS',
      vehicleId: 'v-golf',
      plate: 'W-12345AB',
      make: 'VW',
      model: 'Golf VII',
      ownerName: 'Max Mustermann',
      ownerCustomerId: 'c-max',
    });
    expect(prisma.vehicle.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', vin: 'VWZZZ12345678901' },
      }),
    );
    expect(prisma.customer.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('hands the vehicle over only with confirmOwnerChange and records the former owner', async () => {
    const { prisma, tx } = buildPrisma(GOLF);

    await executeRegisterIntake(
      prisma as never,
      'tenant-1',
      dto({ confirmOwnerChange: true }),
    );

    expect(prisma.customer.create).toHaveBeenCalledTimes(1);
    // Legacy vehicle without party rows: the former owner is stored as an ended OWNER.
    expect(tx.vehicleParty.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        vehicle_id: 'v-golf',
        customer_id: 'c-max',
        role: 'OWNER',
        valid_to: expect.any(Date),
      }),
    });
    expect(tx.vehicleParty.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        customer_id: 'c-new',
        role: 'OWNER',
        valid_to: null,
      }),
    });
  });

  it('registers a new vehicle without confirmation when the VIN is unknown', async () => {
    const { prisma } = buildPrisma(null);
    prisma.$transaction.mockImplementation(() =>
      Promise.resolve({ id: 'v-new' }),
    );

    const result = await executeRegisterIntake(
      prisma as never,
      'tenant-1',
      dto(),
    );

    expect(result).toEqual({ id: 'v-new' });
  });
});
