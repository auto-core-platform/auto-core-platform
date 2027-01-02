import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import {
  CreateLoanerVehicleDto,
  UpdateLoanerVehicleDto,
} from './loaner-vehicle.dto.js';
import {
  CreateLoanerBookingDto,
  HandOverLoanerBookingDto,
  ReturnLoanerBookingDto,
} from './loaner-booking.dto.js';

type Ctor = new () => object;
type Body = Record<string, unknown>;
type Issue = { field: string; code: string };

const VEHICLE_ID = '00000000-0000-4000-8000-000000000001';
const RETURN_BASE: Body = { odometerIn: 100, fuelIn: 50 };
const HANDOVER_BASE: Body = {
  odometerOut: 100,
  fuelOut: 50,
  driverLicenceChecked: true,
  drivers: [{ isCustomer: true, licenceNoExpiry: true }],
};

async function run(cls: Ctor, body: Body): Promise<BadRequestException | null> {
  const pipe = createGlobalValidationPipe();
  try {
    await pipe.transform(body, { type: 'body', metatype: cls });
    return null;
  } catch (error) {
    return error as BadRequestException;
  }
}

const CASES: {
  name: string;
  cls: Ctor;
  base: Body;
  field: string;
  max: number;
  code: string;
}[] = [
  { name: 'POST daily rate', cls: CreateLoanerVehicleDto, base: { vehicleId: VEHICLE_ID, displayName: 'QA' }, field: 'dailyRateCents', max: 100_000, code: 'LOANER_DAILY_RATE_TOO_LARGE' },
  { name: 'PATCH daily rate', cls: UpdateLoanerVehicleDto, base: {}, field: 'dailyRateCents', max: 100_000, code: 'LOANER_DAILY_RATE_TOO_LARGE' },
  { name: 'booking rate', cls: CreateLoanerBookingDto, base: { loanerVehicleId: VEHICLE_ID, customerId: VEHICLE_ID, plannedFrom: '2030-01-01T08:00:00.000Z', plannedTo: '2030-01-02T08:00:00.000Z' }, field: 'dailyRateCents', max: 100_000, code: 'LOANER_DAILY_RATE_TOO_LARGE' },
  { name: 'return fee', cls: ReturnLoanerBookingDto, base: RETURN_BASE, field: 'feeCents', max: 10_000_000, code: 'LOANER_FEE_TOO_LARGE' },
  { name: 'return odometer', cls: ReturnLoanerBookingDto, base: RETURN_BASE, field: 'odometerIn', max: 9_999_999, code: 'LOANER_ODOMETER_TOO_LARGE' },
  { name: 'hand-over odometer', cls: HandOverLoanerBookingDto, base: HANDOVER_BASE, field: 'odometerOut', max: 9_999_999, code: 'LOANER_ODOMETER_TOO_LARGE' },
];

describe('loaner money and odometer limits (AUT-2513)', () => {
  it.each(CASES)('rejects 99999999999 with a coded 400 at the field ($name)', async ({ cls, base, field, code }) => {
    const error = await run(cls, { ...base, [field]: 99_999_999_999 });
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error?.getStatus()).toBe(400);
    const response = error?.getResponse() as { code: string; message: unknown; field_issues: Issue[] };
    expect(response.code).toBe(code);
    expect(response.field_issues).toEqual([{ field, code }]);
    expect(JSON.stringify(response.message)).not.toMatch(/prisma|database|column|P20/i);
  });

  it.each(CASES)('accepts exactly the limit ($name)', async ({ cls, base, field, max }) => {
    expect(await run(cls, { ...base, [field]: max })).toBeNull();
  });

  it.each(CASES)('rejects one above the limit ($name)', async ({ cls, base, field, max, code }) => {
    const error = await run(cls, { ...base, [field]: max + 1 });
    const response = error?.getResponse() as { field_issues: Issue[] };
    expect(response.field_issues).toEqual([{ field, code }]);
  });

  it('still lets PATCH clear the daily rate with null', async () => {
    expect(await run(UpdateLoanerVehicleDto, { dailyRateCents: null })).toBeNull();
  });
});
