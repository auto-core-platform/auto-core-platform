import { UnprocessableEntityException } from '@nestjs/common';
import type { TyreSeason } from '@prisma/client';
import type { CreateTyreWheelDto } from '../tyre-measurement/tyre-measurement.dto.js';

/** A check-in never stores a wheel of another season without being told to; the spare does not count. */
export function assertWheelSeasons(
  setSeason: TyreSeason,
  wheels: readonly CreateTyreWheelDto[],
  confirmed: boolean | undefined,
): void {
  const differs = wheels.some(
    (wheel) => wheel.position !== 'SPARE' && wheel.season !== setSeason,
  );
  if (differs && !confirmed) {
    throw new UnprocessableEntityException({
      code: 'TYRE_WHEEL_SEASON_MISMATCH',
    });
  }
}
