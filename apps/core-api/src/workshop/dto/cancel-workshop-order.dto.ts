import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsOptional, IsUUID, ValidateNested } from 'class-validator';

export class CancelWorkshopOrderReturnLocationDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  reservationId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  locationId!: string;
}

export class CancelWorkshopOrderDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Fallback return bin ID for staged parts when no per-reservation override is given.',
  })
  @IsOptional()
  @IsUUID()
  returnLocationId?: string;

  @ApiPropertyOptional({
    type: [CancelWorkshopOrderReturnLocationDto],
    description: 'Per-reservation return bin overrides for staged parts.',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CancelWorkshopOrderReturnLocationDto)
  returnLocations?: CancelWorkshopOrderReturnLocationDto[];
}

export class CancelWorkshopOrderPreviewLocationDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;
}

export class CancelWorkshopOrderPreviewItemDto {
  @ApiProperty()
  reservationId!: string;

  @ApiProperty()
  lineItemId!: string;

  @ApiProperty({ nullable: true, type: String })
  itemNo!: string | null;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  quantity!: number;

  @ApiProperty({ nullable: true, type: String })
  unit!: string | null;

  @ApiProperty({
    nullable: true,
    type: () => CancelWorkshopOrderPreviewLocationDto,
  })
  originLocation!: CancelWorkshopOrderPreviewLocationDto | null;

  @ApiProperty({
    nullable: true,
    type: () => CancelWorkshopOrderPreviewLocationDto,
  })
  defaultLocation!: CancelWorkshopOrderPreviewLocationDto | null;

  @ApiProperty({
    nullable: true,
    type: () => CancelWorkshopOrderPreviewLocationDto,
  })
  resolvedLocation!: CancelWorkshopOrderPreviewLocationDto | null;

  @ApiProperty({ enum: ['origin', 'default', 'none'] })
  resolutionSource!: 'origin' | 'default' | 'none';
}

export class CancelWorkshopOrderPreviewResponseDto {
  @ApiProperty({ type: [CancelWorkshopOrderPreviewItemDto] })
  stagedParts!: CancelWorkshopOrderPreviewItemDto[];
}
