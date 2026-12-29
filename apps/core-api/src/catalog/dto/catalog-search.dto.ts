import { ApiProperty } from '@nestjs/swagger';
import { LaborTimeCandidateDto } from '../../labor/dto/labor-time-candidate.dto.js';
import {
  LABOR_TIME_AMBIGUITIES,
  LABOR_TIME_SOURCES,
  type LaborTimeAmbiguity,
  type LaborTimeSource,
} from '../../labor/labor-resolve.helpers.js';

export class CatalogLaborSearchItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Time in AW for the order vehicle: the matching fitment time, else the operation standard time; null when ambiguous',
  })
  standardAw!: number | null;

  @ApiProperty({
    enum: LABOR_TIME_SOURCES,
    description: 'Where standardAw comes from, or AMBIGUOUS',
  })
  timeSource!: LaborTimeSource;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Standard time in hours: standardAw × minutes per AW / 60, the same conversion as catalog labor lines',
  })
  standardHours!: number | null;

  @ApiProperty({ enum: LABOR_TIME_AMBIGUITIES, required: false })
  ambiguityReason?: LaborTimeAmbiguity;

  @ApiProperty({ type: () => [LaborTimeCandidateDto], required: false })
  candidates?: LaborTimeCandidateDto[];

  @ApiProperty()
  hourlyRate!: number;

  @ApiProperty({
    type: Number,
    required: false,
    description: 'Fixed price of the operation; absent without one',
  })
  fixedPriceNet?: number;

  @ApiProperty({ type: String, nullable: true })
  categoryName!: string | null;
}

export class CatalogPartSupersededByDto {
  @ApiProperty({ format: 'uuid' })
  catalogItemId!: string;

  @ApiProperty()
  supplierPartNumber!: string;

  @ApiProperty({ description: 'Stock of the successor at the active site' })
  quantityOnHand!: number;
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

  @ApiProperty({
    description: 'Unreserved stock in the bins of the active site (AUT-4057).',
  })
  quantityFree!: number;

  @ApiProperty({ type: String, nullable: true })
  binLocation!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  costPrice!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  retailPrice!: number | null;

  @ApiProperty({
    required: false,
    description: 'Deactivated stock item with stock left (AUT-3143)',
  })
  discontinued?: boolean;

  @ApiProperty({
    type: () => CatalogPartSupersededByDto,
    required: false,
    description:
      'Last part of the supersession chain of a superseded stock item (AUT-4058)',
  })
  supersededBy?: CatalogPartSupersededByDto;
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
