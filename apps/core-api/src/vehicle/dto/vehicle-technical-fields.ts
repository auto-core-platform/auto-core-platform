import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

export const VEHICLE_TYPE_VALUES = [
  'CAR',
  'LIGHT_TRUCK',
  'MOTORCYCLE',
  'TRAILER',
] as const;

export type VehicleType = (typeof VEHICLE_TYPE_VALUES)[number];

export const VEHICLE_TYPE_INVALID = 'VEHICLE_TYPE_INVALID';
export const VEHICLE_POWER_KW_OUT_OF_RANGE = 'VEHICLE_POWER_KW_OUT_OF_RANGE';

export const VEHICLE_FUEL_TYPE_MAX_LENGTH = 60;
export const VEHICLE_COLOR_MAX_LENGTH = 50;
export const VEHICLE_NATIONAL_CODE_MAX_LENGTH = 16;
const VEHICLE_POWER_KW_MAX = 2000;

const coded = (code: string) => ({ context: { summary: code, code } });

export function VehicleTypeField(): PropertyDecorator {
  return applyDecorators(
    ApiPropertyOptional({
      type: String,
      nullable: true,
      enum: [...VEHICLE_TYPE_VALUES],
      description: 'Vehicle type: car, truck up to 3.5 t, motorcycle, trailer.',
    }),
    IsOptional(),
    IsIn(VEHICLE_TYPE_VALUES, coded(VEHICLE_TYPE_INVALID)),
  );
}

export function VehiclePowerKwField(): PropertyDecorator {
  return applyDecorators(
    ApiPropertyOptional({
      type: Number,
      nullable: true,
      minimum: 0,
      maximum: VEHICLE_POWER_KW_MAX,
      description: 'Engine power in kW.',
    }),
    IsOptional(),
    IsInt(coded(VEHICLE_POWER_KW_OUT_OF_RANGE)),
    Min(0, coded(VEHICLE_POWER_KW_OUT_OF_RANGE)),
    Max(VEHICLE_POWER_KW_MAX, coded(VEHICLE_POWER_KW_OUT_OF_RANGE)),
  );
}
