import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
} from 'class-validator';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';
import { PaginationMetaDto } from '../../common/dto/paginated-response.dto.js';

export class GewaehrleistungDueListQueryDto {
  @ApiPropertyOptional({
    enum: [30, 60, 90],
    description: 'Required unless expiredWithinDays is set.',
  })
  @ValidateIf(
    (query: GewaehrleistungDueListQueryDto) =>
      query.expiredWithinDays === undefined,
  )
  @Type(() => Number)
  @IsInt()
  @IsIn([30, 60, 90])
  endsWithinDays?: 30 | 60 | 90;

  @ApiPropertyOptional({
    enum: [30],
    description:
      'Expired Basisfrist of the last 30 days (today excluded). Mutually exclusive with endsWithinDays.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([30])
  expiredWithinDays?: 30;

  @ApiPropertyOptional({ enum: ['gewaehrleistung_ends_on'] })
  @IsOptional()
  @IsString()
  sortField?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';

  @ApiPropertyOptional({ enum: ['offset', 'cursor'] })
  @IsOptional()
  @IsIn(['offset', 'cursor'])
  pagination?: 'offset' | 'cursor';

  @ApiPropertyOptional({
    description:
      'Opaque cursor from meta.nextCursor of the previous cursor page',
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    description: 'Cursor mode only. Default 50, maximum 100.',
  })
  @IsOptional()
  @IsString()
  limit?: string;

  @ApiPropertyOptional({
    description:
      'Not accepted in cursor mode (400 LIST_CURSOR_PARAM_FORBIDDEN).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    description:
      'Not accepted in cursor mode (400 LIST_CURSOR_PARAM_FORBIDDEN).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize?: number;
}

export class GewaehrleistungDueVehicleDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty()
  year!: number;

  @ApiProperty({ type: String, nullable: true })
  vin!: string | null;

  @ApiProperty({ type: String, nullable: true })
  plate!: string | null;
}

export class GewaehrleistungDueCustomerDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  first_name!: string | null;

  @ApiProperty({ type: String, nullable: true })
  last_name!: string | null;

  @ApiProperty({ type: String, nullable: true })
  company_name!: string | null;

  @ApiProperty({ type: String, nullable: true })
  email!: string | null;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;
}

export class GewaehrleistungDueListItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  sale_number!: string;

  @ApiProperty()
  vehicle_id!: string;

  @ApiProperty()
  customer_id!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  handed_over_at!: Date | null;

  @ApiProperty({ type: String, format: 'date' })
  gewaehrleistung_ends_on!: Date;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  presumption_ends_on!: Date | null;

  @ApiProperty({ type: String, nullable: true })
  gewaehrleistung_rule_version!: string | null;

  @ApiProperty({ type: () => GewaehrleistungDueVehicleDto })
  vehicle!: GewaehrleistungDueVehicleDto;

  @ApiProperty({ type: () => GewaehrleistungDueCustomerDto })
  customer!: GewaehrleistungDueCustomerDto;

  @ApiProperty({
    description:
      'False when the customer has no active phone consent or is contact-blocked: do not call.',
  })
  phone_consent_allowed!: boolean;
}

export class GewaehrleistungDueListResponseDto {
  @ApiProperty({ type: [GewaehrleistungDueListItemDto] })
  data!: GewaehrleistungDueListItemDto[];

  @ApiProperty()
  meta!: PaginationMetaDto;
}

export class GewaehrleistungDueCursorPageResponseDto {
  @ApiProperty({ type: [GewaehrleistungDueListItemDto] })
  data!: GewaehrleistungDueListItemDto[];

  @ApiProperty({ type: ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}
