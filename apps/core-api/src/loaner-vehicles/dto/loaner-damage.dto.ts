import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  ArrayMinSize,
  IsBoolean,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  LoanerDamageCostBearer,
  LoanerDamagePhase,
  LoanerDamageZone,
} from '@prisma/client';
import {
  LOANER_DAMAGE_MAX_NEW_PER_PROTOCOL,
  LOANER_DAMAGE_MAX_PHOTO_CHARS,
  LOANER_DAMAGE_NOTE_MAX_LENGTH,
  LOANER_DAMAGE_PHOTO_PATTERN,
} from '../loaner-damage.rules.js';

export class LoanerDamageInputDto {
  @ApiProperty({ enum: LoanerDamageZone })
  @IsEnum(LoanerDamageZone)
  zone!: LoanerDamageZone;

  @ApiProperty({ maxLength: LOANER_DAMAGE_NOTE_MAX_LENGTH })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : (value as unknown),
  )
  @IsString()
  @MinLength(1)
  @MaxLength(LOANER_DAMAGE_NOTE_MAX_LENGTH)
  note!: string;

  @ApiPropertyOptional({
    description:
      'Downscaled camera photo as image data URL (jpeg, png or webp).',
    maxLength: LOANER_DAMAGE_MAX_PHOTO_CHARS,
  })
  @IsOptional()
  @IsString()
  @MaxLength(LOANER_DAMAGE_MAX_PHOTO_CHARS)
  @Matches(LOANER_DAMAGE_PHOTO_PATTERN)
  photoDataUrl?: string;
}

export class LoanerDamageListInputDto {
  @ApiPropertyOptional({ type: [LoanerDamageInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(LOANER_DAMAGE_MAX_NEW_PER_PROTOCOL)
  @ValidateNested({ each: true })
  @Type(() => LoanerDamageInputDto)
  newDamages?: LoanerDamageInputDto[];
}

export class LoanerDamageResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  loanerVehicleId!: string;

  @ApiProperty()
  bookingId!: string;

  @ApiProperty({ enum: LoanerDamagePhase })
  phase!: LoanerDamagePhase;

  @ApiProperty({ enum: LoanerDamageZone })
  zone!: LoanerDamageZone;

  @ApiProperty()
  note!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  repairOrderId?: string | null;

  @ApiProperty({ description: 'The photo is served by the photo endpoint.' })
  hasPhoto!: boolean;

  @ApiProperty()
  createdAt!: Date;
}

export class LoanerDamageListResponseDto {
  @ApiProperty({ type: [LoanerDamageResponseDto] })
  data!: LoanerDamageResponseDto[];
}

export class LoanerBookingDamagesResponseDto {
  @ApiProperty({
    type: [LoanerDamageResponseDto],
    description: 'Damages known when the loan started.',
  })
  atHandover!: LoanerDamageResponseDto[];

  @ApiProperty({ type: [LoanerDamageResponseDto] })
  newAtReturn!: LoanerDamageResponseDto[];
}

export class LoanerDamagePhotoResponseDto {
  @ApiProperty()
  photoDataUrl!: string;
}

export class LoanerDamageOrderDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The returned booking whose new damages the order repairs.',
  })
  @IsUUID()
  bookingId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  orderId!: string;

  @ApiProperty({ enum: LoanerDamageCostBearer })
  @IsEnum(LoanerDamageCostBearer)
  costBearer!: LoanerDamageCostBearer;
}

export class LoanerDamageRepairDto {
  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsUUID(undefined, { each: true })
  damageIds!: string[];

  @ApiPropertyOptional({
    description: 'Also set a vehicle that is in the workshop free again.',
  })
  @IsOptional()
  @IsBoolean()
  release?: boolean;
}

export class LoanerDamageWriteResponseDto {
  @ApiProperty({ description: 'Number of damages updated.' })
  updated!: number;
}
