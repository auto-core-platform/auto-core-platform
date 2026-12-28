import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SEARCH_RESULT_TYPES, type SearchResultType } from '../search.types.js';

export class SearchResultDto {
  @ApiProperty({ enum: SEARCH_RESULT_TYPES })
  type!: SearchResultType;

  @ApiProperty({
    description:
      'Entity id (UUID); for type vehicle_notice the campaign code (e.g. UIA-RC-77).',
  })
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ type: String, nullable: true })
  subtitle!: string | null;

  @ApiProperty({ description: 'App route that opens the entity.' })
  href!: string;

  @ApiProperty({
    description: '1 exact, 0.8 prefix, 0.5 contains.',
    minimum: 0,
    maximum: 1,
  })
  score!: number;

  @ApiPropertyOptional({
    type: Boolean,
    description:
      'True for a similarity hit (probable typo), ranked after all exact hits.',
  })
  fuzzy?: true;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Owning site for site-scoped types.',
  })
  siteId?: string;

  @ApiPropertyOptional({
    description:
      'Parts only: available quantity at the active site, without staging totes and transit.',
  })
  availableQuantity?: number;

  @ApiProperty({
    required: false,
    description: 'Parts only: deactivated part with stock left',
  })
  discontinued?: boolean;

  @ApiProperty({
    required: false,
    description: 'Vendors only: deactivated vendor, after the active hits',
  })
  inactive?: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Parts only: bin with the most available stock at the active site.',
  })
  binLocation?: string | null;

  @ApiPropertyOptional({
    description: 'Parts only: number of further bins with available stock.',
  })
  binLocationMore?: number;

  @ApiPropertyOptional({
    description:
      'Parts only: open quantity on order or in transit to the active site.',
  })
  onOrderQuantity?: number;
}

export class SearchGroupDto {
  @ApiProperty({ enum: SEARCH_RESULT_TYPES })
  type!: SearchResultType;

  @ApiProperty({ type: [SearchResultDto] })
  results!: SearchResultDto[];

  @ApiPropertyOptional({
    enum: ['unavailable'],
    description: 'Set when this type failed; the other groups are still valid.',
  })
  error?: 'unavailable';
}

export class SearchResponseDto {
  @ApiProperty({ type: [SearchGroupDto] })
  groups!: SearchGroupDto[];
}
