import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CustomerContactHintDto } from '../../customer-consent/dto/customer-contact-hint.dto.js';
import { Type } from 'class-transformer';
import {
  ApiFurtherPhones,
  type CustomerPhoneNumberDto,
} from '../../customer/dto/customer-phone-number.dto.js';
import { FollowUpEntryResponseDto } from '../../follow-up/follow-up.dto.js';
import {
  FOLLOW_UP_STAND_FILTERS,
  type FollowUpStandFilter,
} from '../../follow-up/follow-up.status.js';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  PHONE_CONTACT_STATES,
  type PhoneContactState,
} from '../../customer-consent/phone-call-permission.js';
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

  @ApiPropertyOptional({
    enum: FOLLOW_UP_STAND_FILTERS,
    description:
      'Stand of the follow-up: OPEN (no entry), IN_PROGRESS, DONE, ACTIVE (not done, or the resubmission day is reached), FOLLOW_UP_DUE (resubmission day today or earlier, whatever the result; the period parameter is still required but not applied) or ALL (default).',
  })
  @IsOptional()
  @IsIn(FOLLOW_UP_STAND_FILTERS)
  followUpStand?: FollowUpStandFilter;

  @ApiPropertyOptional({
    description:
      'Site of the sale: a site id the caller may use, or ALL for every authorized site. Default: the active site.',
  })
  @IsOptional()
  @Matches(
    /^(ALL|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
  )
  siteId?: string;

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

  @ApiProperty({ enum: ['COMPANY', 'PRIVATE'] })
  type!: 'COMPANY' | 'PRIVATE';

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

  @ApiFurtherPhones()
  further_phones?: CustomerPhoneNumberDto[];
}

export class GewaehrleistungDueWorkOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  order_number!: string;

  @ApiProperty({ enum: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] })
  status!: 'SCHEDULED' | 'INTAKE' | 'IN_PROGRESS';

  @ApiProperty({ type: String, nullable: true })
  scheduled_start_at!: string | null;
}

export class GewaehrleistungDueSiteDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class GewaehrleistungDueListItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: () => GewaehrleistungDueSiteDto, nullable: true })
  site!: GewaehrleistungDueSiteDto | null;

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

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Voluntary dealer guarantee in months from handover (not the legal Gewährleistung); null = none.',
  })
  garantie_months!: number | null;

  @ApiProperty({ type: () => GewaehrleistungDueVehicleDto })
  vehicle!: GewaehrleistungDueVehicleDto;

  @ApiProperty({ type: () => GewaehrleistungDueCustomerDto })
  customer!: GewaehrleistungDueCustomerDto;

  @ApiProperty({ type: () => FollowUpEntryResponseDto, nullable: true })
  follow_up!: FollowUpEntryResponseDto | null;

  @ApiProperty({
    enum: ['OPEN', 'IN_PROGRESS', 'DONE'],
    description:
      'Stand of the case, derived on read (use it instead of follow_up.status, which is stored with the entry): DONE with a standing (or attended, once agreed) appointment or a decline without a resubmission day, else OPEN without an entry, else IN_PROGRESS.',
  })
  stand!: 'OPEN' | 'IN_PROGRESS' | 'DONE';

  @ApiProperty({ type: () => GewaehrleistungDueWorkOrderDto, nullable: true })
  work_order!: GewaehrleistungDueWorkOrderDto | null;

  @ApiProperty({
    description:
      'False when the customer has no active phone consent or is contact-blocked: do not call.',
  })
  phone_consent_allowed!: boolean;

  @ApiProperty({
    enum: PHONE_CONTACT_STATES,
    description:
      'UNKNOWN: never asked for phone consent. BLOCKED: objected, withdrawn or restricted.',
  })
  phone_contact!: PhoneContactState;

  @ApiProperty({ type: () => CustomerContactHintDto, nullable: true })
  customer_hint!: CustomerContactHintDto | null;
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
