import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { VEHICLE_IDENTITY_RESET } from './vehicle-identity.util.js';
import type { VehiclePersistenceService } from './vehicle-persistence.service.js';
import { VehicleWriteService } from './vehicle-write.service.js';

describe('VehicleWriteService', () => {
  const tenantId = 'tenant-1';
  const vehicleId = 'vehicle-1';
  let persistence: {
    findIdentityForUpdate: Mock;
    customerExists: Mock;
    findMakeBrandId: Mock;
    updateIfIdentityUnchanged: Mock;
    updateIfIdentityUnchangedWithMainContact: Mock;
    vehicleExists: Mock;
    findVehicleWithCustomer: Mock;
  };
  let service: VehicleWriteService;

  beforeEach(() => {
    persistence = {
      findIdentityForUpdate: vi.fn(),
      customerExists: vi.fn(),
      findMakeBrandId: vi.fn().mockResolvedValue(null),
      updateIfIdentityUnchanged: vi.fn(),
      updateIfIdentityUnchangedWithMainContact: vi.fn(),
      vehicleExists: vi.fn(),
      findVehicleWithCustomer: vi.fn(),
    };
    service = new VehicleWriteService(
      persistence as unknown as VehiclePersistenceService,
    );
  });

  describe('loadExistingIdentity', () => {
    it('returns the identity snapshot of a tenant vehicle', async () => {
      const identity = {
        id: vehicleId,
        vin: 'WVWZZZ1KZ8W000001',
        plate: 'PLATE-1',
      };
      persistence.findIdentityForUpdate.mockResolvedValue(identity);

      await expect(
        service.loadExistingIdentity(vehicleId, tenantId),
      ).resolves.toBe(identity);
      expect(persistence.findIdentityForUpdate).toHaveBeenCalledWith(
        vehicleId,
        tenantId,
      );
    });

    it('throws not-found when the vehicle is missing from the tenant', async () => {
      persistence.findIdentityForUpdate.mockResolvedValue(null);

      await expect(
        service.loadExistingIdentity('missing', tenantId),
      ).rejects.toThrow(
        new NotFoundException('Vehicle with ID missing not found'),
      );
    });
  });

  describe('prepareCreate', () => {
    it('skips the customer lookup when no customer is referenced', async () => {
      await service.prepareCreate(
        { make: 'Ford', model: 'Focus', year: 2021 },
        tenantId,
      );

      expect(persistence.customerExists).not.toHaveBeenCalled();
    });

    it('rejects a referenced customer that does not exist in the tenant', async () => {
      persistence.customerExists.mockResolvedValue(false);

      await expect(
        service.prepareCreate(
          { make: 'Ford', model: 'Focus', year: 2021, customer_id: 'cust-9' },
          tenantId,
        ),
      ).rejects.toThrow(
        new NotFoundException('Customer with ID cust-9 not found'),
      );
      expect(persistence.customerExists).toHaveBeenCalledWith(
        'cust-9',
        tenantId,
      );
    });

    it('normalizes regulatory fields before building the create payload', async () => {
      const payload = await service.prepareCreate(
        {
          make: 'Ford',
          model: 'Focus',
          year: 2021,
          vin: ' wvwzzz1kz8w000001 ',
          nova_class: ' standard ',
        },
        tenantId,
      );

      expect(payload).toMatchObject({
        vin: 'WVWZZZ1KZ8W000001',
        nova_class: 'STANDARD',
        tenant_id: tenantId,
      });
    });

    it('links the make to the tenant brand master (AUT-2148)', async () => {
      persistence.findMakeBrandId.mockResolvedValue(7);

      const payload = await service.prepareCreate(
        { make: 'Cupra', model: 'Born', year: 2023 },
        tenantId,
      );

      expect(persistence.findMakeBrandId).toHaveBeenCalledWith(
        tenantId,
        'Cupra',
      );
      expect(payload.make_brand_id).toBe(7);
    });

    it('leaves make_brand_id null when the make is not in the master (AUT-2148)', async () => {
      const payload = await service.prepareCreate(
        { make: 'Unbekannt', model: 'X', year: 2023 },
        tenantId,
      );

      expect(payload.make_brand_id).toBeNull();
    });

    it('rejects invalid regulatory fields before any write', async () => {
      await expect(
        service.prepareCreate(
          { make: 'Ford', model: 'Focus', year: 2021, nova_class: 'XYZ' },
          tenantId,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('short chassis numbers (AUT-3647)', () => {
    const oldtimer = {
      id: vehicleId,
      vin: null,
      plate: null,
      year: 1968,
    };

    it('stores a short VIN of a vehicle built before 1981', async () => {
      await expect(
        service.prepareCreate(
          { make: 'Porsche', model: '911', year: 1968, vin: '8113456' },
          tenantId,
        ),
      ).resolves.toMatchObject({ vin: '8113456', tenant_id: tenantId });
    });

    it('judges a new VIN by the stored build year, or by the one in the same update', async () => {
      await expect(
        service.prepareUpdate(oldtimer, { vin: '8113456' }, tenantId),
      ).resolves.toMatchObject({ vin: '8113456' });
      await expect(
        service.prepareUpdate(
          oldtimer,
          { vin: '8113456', year: 2019 },
          tenantId,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('prepareUpdate', () => {
    const existingVehicle = {
      id: vehicleId,
      vin: 'WVWZZZ1KZ8W000001',
      plate: 'PLATE-1',
    };

    it('checks a referenced customer before building the update payload', async () => {
      persistence.customerExists.mockResolvedValue(true);

      await expect(
        service.prepareUpdate(
          existingVehicle,
          { customer_id: 'cust-1' },
          tenantId,
        ),
      ).resolves.toEqual({ customer_id: 'cust-1' });
      expect(persistence.customerExists).toHaveBeenCalledWith(
        'cust-1',
        tenantId,
      );
    });

    it('re-resolves make_brand_id when the make changes (AUT-2148)', async () => {
      persistence.findMakeBrandId.mockResolvedValue(3);

      await expect(
        service.prepareUpdate(existingVehicle, { make: 'Škoda' }, tenantId),
      ).resolves.toEqual({ make: 'Škoda', make_brand_id: 3 });
      expect(persistence.findMakeBrandId).toHaveBeenCalledWith(
        tenantId,
        'Škoda',
      );
    });

    it('does not touch make_brand_id when the make is not part of the update (AUT-2148)', async () => {
      await service.prepareUpdate(existingVehicle, { model: 'Born' }, tenantId);

      expect(persistence.findMakeBrandId).not.toHaveBeenCalled();
    });

    it('keeps the brand link when only the plate changes (AUT-2148)', async () => {
      const payload = await service.prepareUpdate(
        existingVehicle,
        { plate: 'PLATE-2' },
        tenantId,
      );

      expect(payload).not.toHaveProperty('make_brand_id');
      expect(persistence.findMakeBrandId).not.toHaveBeenCalled();
    });

    it('clears identity-derived fields when the plate changes', async () => {
      await expect(
        service.prepareUpdate(existingVehicle, { plate: 'PLATE-2' }, tenantId),
      ).resolves.toEqual({
        plate: 'PLATE-2',
        ...VEHICLE_IDENTITY_RESET,
        identity_resolution_token: null,
      });
    });
  });

  describe('applyUpdate', () => {
    const existingVehicle = {
      id: vehicleId,
      vin: 'WVWZZZ1KZ8W000001',
      plate: 'PLATE-1',
    };
    const data = { plate: 'PLATE-2' };

    it('returns the refetched vehicle after a guarded update', async () => {
      const refetched = { id: vehicleId, customer: null };
      persistence.updateIfIdentityUnchanged.mockResolvedValue(1);
      persistence.findVehicleWithCustomer.mockResolvedValue(refetched);

      await expect(
        service.applyUpdate(vehicleId, tenantId, existingVehicle, data),
      ).resolves.toBe(refetched);
      expect(persistence.updateIfIdentityUnchanged).toHaveBeenCalledWith(
        vehicleId,
        tenantId,
        existingVehicle,
        data,
        undefined,
        undefined,
      );
    });

    it('passes the custom_fields resolver to the guarded update', async () => {
      const resolve = vi.fn();
      persistence.updateIfIdentityUnchanged.mockResolvedValue(1);
      persistence.findVehicleWithCustomer.mockResolvedValue({ id: vehicleId });

      await service.applyUpdate(
        vehicleId,
        tenantId,
        existingVehicle,
        data,
        resolve,
      );

      expect(persistence.updateIfIdentityUnchanged).toHaveBeenCalledWith(
        vehicleId,
        tenantId,
        existingVehicle,
        data,
        resolve,
        undefined,
      );
    });

    it.each([['cust-2'], [null]])(
      'hands the OWNER party over in the same transaction when customer_id is %s',
      async (customerId) => {
        const refetched = { id: vehicleId, customer: null };
        persistence.updateIfIdentityUnchangedWithMainContact.mockResolvedValue(
          1,
        );
        persistence.findVehicleWithCustomer.mockResolvedValue(refetched);

        await expect(
          service.applyUpdate(vehicleId, tenantId, existingVehicle, {
            customer_id: customerId,
          }),
        ).resolves.toBe(refetched);
        expect(persistence.updateIfIdentityUnchanged).not.toHaveBeenCalled();
        expect(
          persistence.updateIfIdentityUnchangedWithMainContact,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            id: vehicleId,
            tenantId,
            customerId,
            data: { customer_id: customerId },
          }),
        );
      },
    );

    it('reports a conflict when the guard missed but the vehicle still exists', async () => {
      persistence.updateIfIdentityUnchanged.mockResolvedValue(0);
      persistence.vehicleExists.mockResolvedValue(true);

      await expect(
        service.applyUpdate(vehicleId, tenantId, existingVehicle, data),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(persistence.findVehicleWithCustomer).not.toHaveBeenCalled();
    });

    it.each([
      [false, { code: 'VEHICLE_FIELD_CONFLICT' }],
      [
        true,
        {
          message: 'Vehicle VIN or plate changed while updating; please retry',
        },
      ],
    ])(
      'when the guard missed and the expected values still match=%s it names the cause',
      async (stillExpected, response) => {
        persistence.updateIfIdentityUnchanged.mockResolvedValue(0);
        persistence.vehicleExists
          .mockResolvedValueOnce(true)
          .mockResolvedValueOnce(stillExpected);

        const error = await service
          .applyUpdate(
            vehicleId,
            tenantId,
            existingVehicle,
            { model: 'Golf' },
            undefined,
            undefined,
            { model: 'Polo' },
          )
          .catch((caught: ConflictException) => caught);

        expect((error as ConflictException).getResponse()).toMatchObject(
          response,
        );
        expect(persistence.vehicleExists).toHaveBeenLastCalledWith(
          vehicleId,
          tenantId,
          { AND: [{ OR: [{ model: 'Polo' }, { model: 'Golf' }] }] },
        );
      },
    );

    it('reports not-found when the guard missed and the vehicle is gone', async () => {
      persistence.updateIfIdentityUnchanged.mockResolvedValue(0);
      persistence.vehicleExists.mockResolvedValue(false);

      await expect(
        service.applyUpdate(vehicleId, tenantId, existingVehicle, data),
      ).rejects.toThrow(new NotFoundException('Vehicle not found'));
    });

    it('reports not-found when the refetch finds nothing', async () => {
      persistence.updateIfIdentityUnchanged.mockResolvedValue(1);
      persistence.findVehicleWithCustomer.mockResolvedValue(null);

      await expect(
        service.applyUpdate(vehicleId, tenantId, existingVehicle, data),
      ).rejects.toThrow(new NotFoundException('Vehicle not found'));
    });
  });
});
