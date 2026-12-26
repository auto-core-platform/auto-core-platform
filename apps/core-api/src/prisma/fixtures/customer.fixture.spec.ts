import { normalizePhone } from '../../customer/customer-phone.util.js';
import { seedCustomersAndVehicles } from './customer.fixture.js';

describe('customer.fixture', () => {
  it('creates missing customers and vehicles', async () => {
    const mockPrisma: any = {
      customer: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }) => ({
          id: `cust-${data.first_name}`,
          ...data,
        })),
        update: jest.fn(),
      },
      vehicle: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }) => ({
          id: `veh-${data.vin}`,
          ...data,
        })),
      },
      importMappingProfile: {
        upsert: jest.fn().mockResolvedValue({}),
      },
      importSource: {
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue({}),
      },
    };

    const result = await seedCustomersAndVehicles(mockPrisma, 'tenant-1');

    expect(result.customers).toHaveLength(5);
    expect(result.vehicleCount).toBe(6);
    expect(mockPrisma.customer.create).toHaveBeenCalledTimes(5);
    expect(mockPrisma.customer.update).not.toHaveBeenCalled();
    expect(mockPrisma.vehicle.create).toHaveBeenCalledTimes(6);

    const vehicleArgs = mockPrisma.vehicle.create.mock.calls[0][0];
    expect(vehicleArgs.data.tenant_id).toBe('tenant-1');
    expect(vehicleArgs.data.customer_id).toBe('cust-Max');
    for (const [{ data }] of mockPrisma.vehicle.create.mock.calls) {
      expect(data.plate_normalized).toBe(
        data.plate.replace(/[\s.-]+/g, '').toUpperCase(),
      );
    }
    for (const [{ data }] of mockPrisma.customer.create.mock.calls) {
      expect(data.phone_digits).toBe(normalizePhone(data.phone));
    }
  });

  it('updates the oldest customer of a sample address instead of creating another (AUT-4311)', async () => {
    const mockPrisma: any = {
      customer: {
        findFirst: jest
          .fn()
          .mockImplementation(async ({ where }) => ({ id: where.email })),
        create: jest.fn(),
        update: jest.fn().mockImplementation(async ({ where, data }) => ({
          id: where.id,
          ...data,
        })),
      },
      vehicle: { findFirst: jest.fn().mockResolvedValue({ id: 'veh' }) },
      importMappingProfile: { upsert: jest.fn().mockResolvedValue({}) },
      importSource: {
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue({}),
      },
    };

    await seedCustomersAndVehicles(mockPrisma, 'tenant-1');

    expect(mockPrisma.customer.create).not.toHaveBeenCalled();
    expect(mockPrisma.customer.update).toHaveBeenCalledTimes(5);
    for (const [{ where }] of mockPrisma.customer.findFirst.mock.calls) {
      expect(where.tenant_id).toBe('tenant-1');
    }
    for (const [{ data }] of mockPrisma.customer.update.mock.calls) {
      expect(data.phone_digits).toBe(normalizePhone(data.phone));
    }
  });
});
