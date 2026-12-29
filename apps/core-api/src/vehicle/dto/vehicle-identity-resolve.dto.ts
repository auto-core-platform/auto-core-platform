import { ApiProperty } from '@nestjs/swagger';
import {
  VEHICLE_IDENTITY_FIELDS,
  type VehicleIdentityField,
} from '../vehicle-identity-merge.js';
import { VehicleResponseDto } from './vehicle-response.dto.js';

const VALUE = { oneOf: [{ type: 'string' }, { type: 'number' }] };

export class VehicleIdentityDifferenceDto {
  @ApiProperty({ enum: VEHICLE_IDENTITY_FIELDS })
  field!: VehicleIdentityField;

  @ApiProperty({ ...VALUE, description: 'Value the car keeps.' })
  current!: string | number;

  @ApiProperty({ ...VALUE, description: 'Value the data provider reports.' })
  suggested!: string | number;
}

export class VehicleIdentityResolveResponseDto extends VehicleResponseDto {
  @ApiProperty({
    type: () => [VehicleIdentityDifferenceDto],
    description: 'Filled fields the lookup left unchanged.',
  })
  differences!: VehicleIdentityDifferenceDto[];
}
