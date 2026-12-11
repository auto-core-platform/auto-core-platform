import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LoanerDamageInputDto } from './dto/loaner-damage.dto.js';
import {
  findLoanerDamagePhoto,
  listLoanerVehicleDamages,
  recordLoanerDamages,
} from './loaner-damage.helpers.js';

const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

describe('recordLoanerDamages', () => {
  it('stores each new damage tenant-scoped with phase, zone and photo', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 2 });
    const count = await recordLoanerDamages(
      { loanerVehicleDamage: { createMany } } as never,
      {
        tenantId: 't-1',
        loanerVehicleId: 'lv-1',
        bookingId: 'b-1',
        phase: 'RETURN',
        damages: [
          { zone: 'REAR_RIGHT', note: 'Kratzer Stoßstange', photoDataUrl: PHOTO },
          { zone: 'ROOF', note: 'Delle' },
        ],
      },
    );
    expect(count).toBe(2);
    expect(createMany.mock.calls[0][0].data).toEqual([
      {
        tenant_id: 't-1',
        loaner_vehicle_id: 'lv-1',
        booking_id: 'b-1',
        phase: 'RETURN',
        zone: 'REAR_RIGHT',
        note: 'Kratzer Stoßstange',
        photo_data_url: PHOTO,
      },
      {
        tenant_id: 't-1',
        loaner_vehicle_id: 'lv-1',
        booking_id: 'b-1',
        phase: 'RETURN',
        zone: 'ROOF',
        note: 'Delle',
        photo_data_url: null,
      },
    ]);
  });

  it('writes nothing when no damage is reported (empty state)', async () => {
    const createMany = jest.fn();
    const count = await recordLoanerDamages(
      { loanerVehicleDamage: { createMany } } as never,
      {
        tenantId: 't-1',
        loanerVehicleId: 'lv-1',
        bookingId: 'b-1',
        phase: 'HANDOVER',
        damages: undefined,
      },
    );
    expect(count).toBe(0);
    expect(createMany).not.toHaveBeenCalled();
  });
});

describe('listLoanerVehicleDamages', () => {
  it('lists the newest known damages of one vehicle within the tenant, oldest first, without photos', async () => {
    const createdAt = new Date('2026-12-01T08:00:00.000Z');
    const row = (id: string) => ({
      id,
      tenant_id: 't-1',
      loaner_vehicle_id: 'lv-1',
      booking_id: 'b-0',
      phase: 'RETURN',
      zone: 'REAR_RIGHT',
      note: 'Kratzer',
      createdAt,
    });
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([row('d-2'), row('d-1')])
      .mockResolvedValueOnce([{ id: 'd-1' }]);
    const result = await listLoanerVehicleDamages(
      { loanerVehicleDamage: { findMany } } as never,
      't-1',
      'lv-1',
    );
    const listQuery = findMany.mock.calls[0][0];
    expect(listQuery.where).toEqual({
      tenant_id: 't-1',
      loaner_vehicle_id: 'lv-1',
    });
    expect(listQuery.take).toBe(50);
    expect(listQuery.select).not.toHaveProperty('photo_data_url');
    expect(findMany.mock.calls[1][0].where).toMatchObject({
      tenant_id: 't-1',
      loaner_vehicle_id: 'lv-1',
    });
    expect(result.map((entry) => [entry.id, entry.hasPhoto])).toEqual([
      ['d-1', true],
      ['d-2', false],
    ]);
    expect(result[0]).not.toHaveProperty('photoDataUrl');
  });
});

describe('findLoanerDamagePhoto', () => {
  it('reads the photo scoped by tenant, vehicle and damage', async () => {
    const findFirst = jest
      .fn()
      .mockResolvedValue({ photo_data_url: 'data:image/png;base64,AA==' });
    const photo = await findLoanerDamagePhoto(
      { loanerVehicleDamage: { findFirst } } as never,
      't-1',
      'lv-1',
      'd-1',
    );
    expect(photo).toBe('data:image/png;base64,AA==');
    expect(findFirst.mock.calls[0][0].where).toEqual({
      tenant_id: 't-1',
      loaner_vehicle_id: 'lv-1',
      id: 'd-1',
    });
  });

  it('returns null for an unknown damage', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    await expect(
      findLoanerDamagePhoto(
        { loanerVehicleDamage: { findFirst } } as never,
        't-1',
        'lv-1',
        'd-x',
      ),
    ).resolves.toBeNull();
  });
});

describe('LoanerDamageInputDto', () => {
  async function errorsFor(payload: object) {
    const dto = plainToInstance(LoanerDamageInputDto, payload);
    return (await validate(dto)).map((error) => error.property);
  }

  it('accepts a zone, note and image data url', async () => {
    expect(
      await errorsFor({ zone: 'FRONT', note: ' Kratzer ', photoDataUrl: PHOTO }),
    ).toEqual([]);
  });

  it('rejects unknown zones, empty notes and non-image photo payloads', async () => {
    expect(await errorsFor({ zone: 'NOPE', note: 'x' })).toEqual(['zone']);
    expect(await errorsFor({ zone: 'FRONT', note: '   ' })).toEqual(['note']);
    expect(
      await errorsFor({
        zone: 'FRONT',
        note: 'x',
        photoDataUrl: 'data:text/html;base64,PHNjcmlwdD4=',
      }),
    ).toEqual(['photoDataUrl']);
  });
});
