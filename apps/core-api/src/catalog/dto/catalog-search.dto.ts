import { ApiProperty } from '@nestjs/swagger';

export class CatalogLaborSearchItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({
    description:
      'Time in AW for the order vehicle: the matching fitment time, else the operation standard time',
  })
  standardAw!: number;

  @ApiProperty({
    enum: ['FITMENT', 'OPERATION'],
    description: 'Where standardAw comes from (vehicle fitment or operation)',
  })
  timeSource!: 'FITMENT' | 'OPERATION';

  @ApiProperty({
    description:
      'Standard time in hours: standardAw × minutes per AW / 60, the same conversion as catalog labor lines',
  })
  standardHours!: number;

  @ApiProperty()
  hourlyRate!: number;

  @ApiProperty({ type: String, nullable: true })
  categoryName!: string | null;
}

export class CatalogPartSearchItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Stock item id when the hit is a stock item; null for a master-part hit (free text when added).',
  })
  catalogItemId!: string | null;

  @ApiProperty()
  supplierPartNumber!: string;

  @ApiProperty({ type: String, nullable: true })
  oemNumber!: string | null;

  @ApiProperty()
  description!: string;

  @ApiProperty({ type: String, nullable: true })
  brand!: string | null;

  @ApiProperty()
  quantityOnHand!: number;

  @ApiProperty({ type: String, nullable: true })
  binLocation!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  costPrice!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  retailPrice!: number | null;
}

export class CatalogSearchMetaDto {
  @ApiProperty()
  laborCount!: number;

  @ApiProperty()
  partCount!: number;

  @ApiProperty()
  limit!: number;
}

export class CatalogSearchResponseDto {
  @ApiProperty({ type: [CatalogLaborSearchItemDto] })
  labor!: CatalogLaborSearchItemDto[];

  @ApiProperty({ type: [CatalogPartSearchItemDto] })
  parts!: CatalogPartSearchItemDto[];

  @ApiProperty({ type: () => CatalogSearchMetaDto })
  meta!: CatalogSearchMetaDto;
}
