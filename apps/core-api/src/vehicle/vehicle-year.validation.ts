import { BadRequestException } from '@nestjs/common';

export const VEHICLE_YEAR_OUT_OF_RANGE_CODE = 'VEHICLE_YEAR_OUT_OF_RANGE';

export const VEHICLE_YEAR_MIN = 1900;

const VIENNA_TIME_ZONE = 'Europe/Vienna';

function currentViennaYear(now: Date): number {
  return Number.parseInt(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: VIENNA_TIME_ZONE,
      year: 'numeric',
    }).format(now),
    10,
  );
}

/** Newest accepted model year: the current year plus one (next model year is sold early). */
export function maxVehicleYear(now: Date = new Date()): number {
  return currentViennaYear(now) + 1;
}

export function assertVehicleYear(
  year: number | undefined | null,
  now: Date = new Date(),
): void {
  if (year === undefined || year === null) {
    return;
  }
  const max = maxVehicleYear(now);
  if (!Number.isInteger(year) || year < VEHICLE_YEAR_MIN || year > max) {
    throw new BadRequestException({
      code: VEHICLE_YEAR_OUT_OF_RANGE_CODE,
      message: `year must be an integer between ${VEHICLE_YEAR_MIN} and ${max}`,
      field: 'year',
    });
  }
}
