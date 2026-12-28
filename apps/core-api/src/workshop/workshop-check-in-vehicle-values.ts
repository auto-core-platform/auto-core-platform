import type { Prisma } from '@prisma/client';
import type { UpdateWorkshopCheckInDto } from './dto/workshop-check-in.dto.js';

/** AUT-3912: a number replaces "not readable"; ticking "not readable" removes the number. */
export function checkInVehicleValuePatch(
  dto: UpdateWorkshopCheckInDto,
): Prisma.WorkshopCheckInUpdateManyMutationInput {
  const patch: Prisma.WorkshopCheckInUpdateManyMutationInput = {};
  if (dto.odometer_unreadable !== undefined) {
    patch.odometer_unreadable = dto.odometer_unreadable;
    if (dto.odometer_unreadable) patch.odometer = null;
  }
  if (dto.fuel_level_unreadable !== undefined) {
    patch.fuel_level_unreadable = dto.fuel_level_unreadable;
    if (dto.fuel_level_unreadable) patch.fuel_level = null;
  }
  if (dto.odometer !== undefined) {
    patch.odometer = dto.odometer;
    patch.odometer_unreadable = false;
  }
  if (dto.fuel_level !== undefined) {
    patch.fuel_level = dto.fuel_level;
    patch.fuel_level_unreadable = false;
  }
  return patch;
}
