import { ApiProperty } from '@nestjs/swagger';
import { VehiclePartyRole } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID } from 'class-validator';
import { VehiclePartyCustomerDto } from './vehicle-party.dto.js';

export class VehicleOldPayerDto {
  @ApiProperty()
  party_id!: string;

  @ApiProperty()
  vehicle_id!: string;

  @ApiProperty({ type: String, nullable: true })
  plate!: string | null;

  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty({ enum: VehiclePartyRole, enumName: 'VehiclePartyRole' })
  role!: VehiclePartyRole;

  @ApiProperty({ type: () => VehiclePartyCustomerDto })
  payer!: VehiclePartyCustomerDto;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  payer_since!: string | null;

  @ApiProperty({ type: () => VehiclePartyCustomerDto })
  owner!: VehiclePartyCustomerDto;

  @ApiProperty({ type: String, format: 'date' })
  owner_since!: string;
}

export class VehicleOldPayersResponseDto {
  @ApiProperty({ type: [VehicleOldPayerDto] })
  data!: VehicleOldPayerDto[];
}

export class EndVehicleOldPayersDto {
  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  party_ids!: string[];
}

export class EndVehicleOldPayersResponseDto {
  @ApiProperty()
  ended!: number;
}
