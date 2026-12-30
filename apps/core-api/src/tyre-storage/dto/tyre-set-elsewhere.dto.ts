import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TyreSeason, TyreSetStatus } from '@prisma/client';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class TyreSetElsewhereQueryDto {
  @ApiPropertyOptional({
    description: 'Same free text as the tyre storage list.',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    description: 'One set, for a link that was not found.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ enum: TyreSeason, enumName: 'TyreSeason' })
  @IsOptional()
  @IsEnum(TyreSeason)
  season?: TyreSeason;

  @ApiPropertyOptional({ enum: TyreSetStatus, enumName: 'TyreSetStatus' })
  @IsOptional()
  @IsEnum(TyreSetStatus)
  status?: TyreSetStatus;
}

export class TyreSetElsewhereRowDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty()
  siteName!: string;

  @ApiProperty({ enum: TyreSetStatus, enumName: 'TyreSetStatus' })
  status!: TyreSetStatus;

  @ApiProperty({ type: String, nullable: true })
  locationCode!: string | null;

  @ApiProperty({ type: String, nullable: true })
  binLabel!: string | null;
}

export class TyreSetElsewhereResponseDto {
  @ApiProperty()
  activeSiteName!: string;

  @ApiProperty({ description: 'All matches; `data` holds the first few.' })
  total!: number;

  @ApiProperty({ type: TyreSetElsewhereRowDto, isArray: true })
  data!: TyreSetElsewhereRowDto[];
}
