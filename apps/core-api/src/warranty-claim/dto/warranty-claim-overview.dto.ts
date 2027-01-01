import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsArray, IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { WarrantyClaimStatus, WarrantyClaimType } from '@prisma/client';
import { parseStatusFilter } from './warranty-claim.dto.js';

export const WARRANTY_CLAIM_OVERVIEW_PAGE_SIZE = 50;

export class ListWarrantyClaimOverviewQueryDto {
  @ApiPropertyOptional({
    enum: WarrantyClaimStatus,
    isArray: true,
    description:
      'Only claims in these statuses. Repeat the parameter or pass a comma-separated list.',
  })
  @IsOptional()
  @Transform(({ value }) => parseStatusFilter(value))
  @IsArray()
  @IsEnum(WarrantyClaimStatus, { each: true })
  status?: WarrantyClaimStatus[];

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: 10_000,
    default: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: 100,
    default: WARRANTY_CLAIM_OVERVIEW_PAGE_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class WarrantyClaimOverviewRowDto {
  @ApiProperty() id!: string;
  @ApiProperty() workshopOrderId!: string;
  @ApiProperty() orderNumber!: string;
  @ApiProperty() siteId!: string;
  @ApiProperty() siteName!: string;
  @ApiProperty({
    description:
      "False when the order belongs to another of the caller's sites, which has to be switched to before it opens.",
  })
  isActiveSite!: boolean;
  @ApiProperty({ description: 'Make and model of the order vehicle' })
  vehicleName!: string;
  @ApiProperty({ nullable: true, type: String }) vehiclePlate!: string | null;
  @ApiProperty({ enum: WarrantyClaimType }) type!: WarrantyClaimType;
  @ApiProperty({ enum: WarrantyClaimStatus }) status!: WarrantyClaimStatus;
  @ApiProperty({ nullable: true, type: String, description: 'EUR, net' })
  claimedAmountNet!: string | null;
  @ApiProperty({ nullable: true, type: String, example: '2026-10-10' })
  submitByDate!: string | null;
  @ApiProperty({ nullable: true, type: String, example: '2026-10-20' })
  followUpDate!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

class WarrantyClaimOverviewMetaDto {
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
}

export class WarrantyClaimOverviewResponseDto {
  @ApiProperty({ type: [WarrantyClaimOverviewRowDto] })
  data!: WarrantyClaimOverviewRowDto[];
  @ApiProperty({ type: WarrantyClaimOverviewMetaDto })
  meta!: WarrantyClaimOverviewMetaDto;
}
