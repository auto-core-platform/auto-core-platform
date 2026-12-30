import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TyreSeason, TyreSetStatus } from '@prisma/client';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class TyreSetSearchQueryDto {
  @ApiPropertyOptional({
    description: 'Licence plate, rack or bin, or TS number.',
    maxLength: 60,
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;
}

/** A hit of the workshop-floor search: no customer data and no fee (AUT-4182). */
export class TyreSetSearchHitDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'TS-000042' })
  number!: string;

  @ApiProperty({ enum: TyreSeason, enumName: 'TyreSeason' })
  season!: TyreSeason;

  @ApiProperty({ enum: TyreSetStatus, enumName: 'TyreSetStatus' })
  status!: TyreSetStatus;

  @ApiProperty({ nullable: true, type: String })
  vehiclePlate!: string | null;

  @ApiProperty({ nullable: true, type: String })
  locationCode!: string | null;

  @ApiProperty({ nullable: true, type: String })
  binLabel!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'Prepared, so not in its bin at the moment (AUT-4198).',
  })
  preparedSince!: string | null;
}

export class TyreSetSearchResponseDto {
  @ApiProperty({ type: [TyreSetSearchHitDto] })
  data!: TyreSetSearchHitDto[];

  @ApiProperty({ description: 'More sets match than are listed.' })
  hasMore!: boolean;
}

export class TyreRackDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: ['customer_storage'] })
  type!: 'customer_storage';
}
