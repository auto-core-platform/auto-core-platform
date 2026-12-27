import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VehiclePartyRole } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { VehiclePartyCustomerDto } from './vehicle-party.dto.js';

export class ListOldPayersQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 10_000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;

  @ApiPropertyOptional({ default: 25, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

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

  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;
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
