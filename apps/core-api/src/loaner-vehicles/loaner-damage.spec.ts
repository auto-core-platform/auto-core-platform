import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LoanerDamageInputDto } from './dto/loaner-damage.dto.js';
import {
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
  it('lists the known damages of one vehicle within the tenant, oldest first', async () => {
    const createdAt = new Date('2026-12-01T08:00:00.000Z');
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'd-1',
        tenant_id: 't-1',
        loaner_vehicle_id: 'lv-1',
        booking_id: 'b-0',
        phase: 'RETURN',
        zone: 'REAR_RIGHT',
        note: 'Kratzer',
        photo_data_url: null,
        createdAt,
      },
    ]);
    const result = await listLoanerVehicleDamages(
      { loanerVehicleDamage: { findMany } } as never,
      't-1',
      'lv-1',
    );
    expect(findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 't-1',
      loaner_vehicle_id: 'lv-1',
    });
    expect(result).toEqual([
      {
        id: 'd-1',
        loanerVehicleId: 'lv-1',
        bookingId: 'b-0',
        phase: 'RETURN',
        zone: 'REAR_RIGHT',
        note: 'Kratzer',
        photoDataUrl: null,
        createdAt,
      },
    ]);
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
