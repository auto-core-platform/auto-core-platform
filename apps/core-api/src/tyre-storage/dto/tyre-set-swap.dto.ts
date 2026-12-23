import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { TyreRimType, TyreSeason } from '@prisma/client';
import { CHECK_IN_MAX_ODOMETER } from '../../workshop/workshop-check-in.rules.js';

const MAX_TEXT_LENGTH = 120;

/** The removed set, when it is not yet known to the system. */
export class TyreSwapNewSetDto {
  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiProperty()
  @IsUUID()
  vehicleId!: string;

  @ApiProperty({ maxLength: MAX_TEXT_LENGTH })
  @IsString()
  @MaxLength(MAX_TEXT_LENGTH)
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

  @ApiPropertyOptional({ maxLength: MAX_TEXT_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_TEXT_LENGTH)
  binLabel?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: CHECK_IN_MAX_ODOMETER })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(CHECK_IN_MAX_ODOMETER)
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

  @ApiPropertyOptional({
    enum: TyreRimType,
    enumName: 'TyreRimType',
    description: 'Of the removed set; omitted keeps a known set’s value.',
  })
  @IsOptional()
  @IsEnum(TyreRimType)
  rimType?: TyreRimType;

  @ApiPropertyOptional({
    description:
      'Hands out outgoingId although another set is assigned to workshopOrderId.',
  })
  @IsOptional()
  @IsBoolean()
  confirmOtherSet?: boolean;
}
