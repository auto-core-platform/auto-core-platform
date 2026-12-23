import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { TyreSeason } from '@prisma/client';

/** The removed set, when it is not yet known to the system. */
export class TyreSwapNewSetDto {
  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiProperty()
  @IsUUID()
  vehicleId!: string;

  @ApiProperty()
  @IsString()
  label!: string;

  @ApiProperty({ enum: TyreSeason, enumName: 'TyreSeason' })
  @IsEnum(TyreSeason)
  season!: TyreSeason;

  @ApiPropertyOptional({ default: 4 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(6)
  tyreCount?: number;
}

/** Räderwechsel: exactly one of `incomingId` (known set) and `newSet`. */
export class TyreSetSwapDto {
  @ApiProperty()
  @IsUUID()
  workshopOrderId!: string;

  @ApiProperty({ description: 'Stored set that is handed out.' })
  @IsUUID()
  outgoingId!: string;

  @ApiProperty({ description: 'Rack of the removed set.' })
  @IsUUID()
  locationId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  binLabel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  odometer?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  incomingId?: string;

  @ApiPropertyOptional({ type: TyreSwapNewSetDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TyreSwapNewSetDto)
  newSet?: TyreSwapNewSetDto;
}
