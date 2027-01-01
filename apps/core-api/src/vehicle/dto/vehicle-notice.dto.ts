import { CustomerContactHintDto } from '../../customer-consent/dto/customer-contact-hint.dto.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  VehicleInventoryRole,
  VehicleNoticeResolutionReason,
  VehicleNoticeStatus,
  VehicleNoticeType,
  VehicleRecordSource,
  WorkshopOrderStatus,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ApiFurtherPhones,
  type CustomerPhoneNumberDto,
} from '../../customer/dto/customer-phone-number.dto.js';
import { FollowUpEntryResponseDto } from '../../follow-up/follow-up.dto.js';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';

/** Note types of the free-text note endpoint; campaigns and recalls have their own endpoint and permission. */
export const MANUAL_NOTICE_TYPES = [
  VehicleNoticeType.REMARK,
  VehicleNoticeType.WARNING,
] as const;

export class CreateVehicleNoticeDto {
  @ApiProperty({
    enum: MANUAL_NOTICE_TYPES,
    enumName: 'VehicleNoticeManualType',
  })
  @IsIn(MANUAL_NOTICE_TYPES)
  type!: (typeof MANUAL_NOTICE_TYPES)[number];

  @ApiProperty({ maxLength: 255 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 4000 })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  body?: string | null;
}

export const CAMPAIGN_NOTICE_TYPES = [
  VehicleNoticeType.RECALL,
  VehicleNoticeType.CAMPAIGN,
] as const;

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateVehicleCampaignDto {
  @ApiProperty({
    enum: CAMPAIGN_NOTICE_TYPES,
    enumName: 'VehicleActionNoticeType',
  })
  @IsIn(CAMPAIGN_NOTICE_TYPES)
  type!: (typeof CAMPAIGN_NOTICE_TYPES)[number];

  @ApiProperty({
    maxLength: 100,
    description: 'Campaign code of the manufacturer, once per vehicle.',
  })
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  external_ref!: string;

  @ApiProperty({ maxLength: 255 })
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title!: string;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  @IsOptional()
  @IsCalendarDate('VALIDATION_FAILED')
  due_date?: string | null;
}

export class UpdateVehicleNoticeDto {
  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 4000 })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  body?: string | null;
}

export class ResolveVehicleNoticeDto {
  @ApiPropertyOptional({
    description:
      'Workshop order that did the work. Same vehicle only. Omitted keeps the planned order, null links none.',
    type: String,
    format: 'uuid',
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  workshop_order_id?: string | null;

  @ApiPropertyOptional({
    enum: [VehicleNoticeStatus.DONE, VehicleNoticeStatus.DISMISSED],
    enumName: 'VehicleNoticeResolution',
    description: 'DONE by default. DISMISSED never links an order.',
  })
  @IsOptional()
  @IsIn([VehicleNoticeStatus.DONE, VehicleNoticeStatus.DISMISSED])
  status?: 'DONE' | 'DISMISSED';

  @ApiPropertyOptional({
    enum: VehicleNoticeResolutionReason,
    enumName: 'VehicleNoticeResolutionReason',
    description:
      'Required when the notice is dismissed or done without a workshop order. Ignored when an order did the work.',
  })
  @IsOptional()
  @IsEnum(VehicleNoticeResolutionReason)
  resolution_reason?: VehicleNoticeResolutionReason;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 500,
    description: 'Optional note to the reason. Blank counts as none.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(500)
  resolution_note?: string | null;
}

export class ListVehicleNoticesQueryDto {
  @ApiPropertyOptional({
    enum: VehicleNoticeStatus,
    enumName: 'VehicleNoticeStatus',
  })
  @IsOptional()
  @IsEnum(VehicleNoticeStatus)
  status?: VehicleNoticeStatus;
}

export const OPEN_NOTICE_STATES = [
  'OPEN',
  'PLANNED',
  'DONE',
  'DISMISSED',
] as const;

export const OPEN_NOTICE_OWNERSHIPS = ['CUSTOMER', 'STOCK'] as const;

export const OPEN_NOTICE_CONTACT_FILTERS = [
  'NOT_CONTACTED',
  'RESUBMISSION_DUE',
] as const;

export class ListOpenVehicleNoticesQueryDto {
  @ApiPropertyOptional({ description: 'Campaign code, case-insensitive part.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  external_ref?: string;

  @ApiPropertyOptional({
    description: 'Make key from the open-makes list; accent-insensitive.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  make?: string;

  @ApiPropertyOptional({
    description:
      'Licence plate (any spelling), VIN part or customer name (first and last name in any order).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    enum: [VehicleNoticeType.CAMPAIGN, VehicleNoticeType.RECALL],
    enumName: 'VehicleActionNoticeType',
  })
  @IsOptional()
  @IsIn([VehicleNoticeType.CAMPAIGN, VehicleNoticeType.RECALL])
  type?: 'CAMPAIGN' | 'RECALL';

  @ApiPropertyOptional({
    enum: OPEN_NOTICE_OWNERSHIPS,
    enumName: 'OpenVehicleNoticeOwnership',
    description:
      'CUSTOMER = customer vehicles, STOCK = dealer stock (new, used, demo). Omitted = both.',
  })
  @IsOptional()
  @IsIn(OPEN_NOTICE_OWNERSHIPS)
  ownership?: (typeof OPEN_NOTICE_OWNERSHIPS)[number];

  @ApiPropertyOptional({
    description: 'Exact campaign code of one action (summary row click).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  action_ref?: string;

  @ApiPropertyOptional({
    enum: OPEN_NOTICE_STATES,
    enumName: 'OpenVehicleNoticeState',
    description:
      'OPEN = open and not planned, PLANNED = open with a workshop order, DONE, DISMISSED. Omitted = open incl. planned.',
  })
  @IsOptional()
  @IsIn(OPEN_NOTICE_STATES)
  state?: (typeof OPEN_NOTICE_STATES)[number];

  @ApiPropertyOptional({
    enum: OPEN_NOTICE_CONTACT_FILTERS,
    enumName: 'OpenVehicleNoticeContactFilter',
    description:
      'NOT_CONTACTED = no follow-up entry yet, RESUBMISSION_DUE = latest entry in progress with a resubmission day of today or earlier (Europe/Vienna).',
  })
  @IsOptional()
  @IsIn(OPEN_NOTICE_CONTACT_FILTERS)
  contact?: (typeof OPEN_NOTICE_CONTACT_FILTERS)[number];

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class VehicleNoticeResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  vehicle_id!: string;

  @ApiProperty({ enum: VehicleNoticeType, enumName: 'VehicleNoticeType' })
  type!: VehicleNoticeType;

  @ApiProperty()
  title!: string;

  @ApiProperty({ type: String, nullable: true })
  body!: string | null;

  @ApiProperty({ enum: VehicleNoticeStatus, enumName: 'VehicleNoticeStatus' })
  status!: VehicleNoticeStatus;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  due_date!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  due_mileage!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Campaign code for CAMPAIGN and RECALL.',
  })
  external_ref!: string | null;

  @ApiProperty({ enum: VehicleRecordSource, enumName: 'VehicleRecordSource' })
  source!: VehicleRecordSource;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolved_at!: Date | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Workshop order of the campaign task. While OPEN the task is planned; once DONE the order did the work.',
  })
  workshop_order_id!: string | null;

  @ApiProperty({ type: String, nullable: true })
  workshop_order_number!: string | null;

  @ApiProperty({
    enum: VehicleNoticeResolutionReason,
    enumName: 'VehicleNoticeResolutionReason',
    nullable: true,
    description: 'Why the notice was closed without a workshop order.',
  })
  resolution_reason!: VehicleNoticeResolutionReason | null;

  @ApiProperty({ type: String, nullable: true })
  resolution_note!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}

export class VehicleNoticesResponseDto {
  @ApiProperty({
    type: [VehicleNoticeResponseDto],
    description: 'Open notices first, then resolved ones, newest first.',
  })
  data!: VehicleNoticeResponseDto[];

  @ApiProperty({ description: 'Number of OPEN notices.' })
  open_count!: number;
}

export class OpenVehicleNoticeVehicleDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty({ type: String, nullable: true })
  plate!: string | null;

  @ApiProperty({ type: String, nullable: true })
  vin!: string | null;

  @ApiProperty({ enum: VehicleInventoryRole, enumName: 'VehicleInventoryRole' })
  inventory_role!: VehicleInventoryRole;

  @ApiProperty({ type: String, nullable: true })
  customer_id!: string | null;
}

export class OpenVehicleNoticeCustomerDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;

  @ApiFurtherPhones()
  further_phones?: CustomerPhoneNumberDto[];

  @ApiProperty({ type: String, nullable: true })
  email!: string | null;

  @ApiProperty({
    description:
      'May this customer be called about this notice? Safety recalls always, campaigns only with phone consent.',
  })
  phone_consent_allowed!: boolean;
}

export class OpenVehicleNoticeOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  order_number!: string;

  @ApiProperty({ enum: WorkshopOrderStatus, enumName: 'WorkshopOrderStatus' })
  status!: WorkshopOrderStatus;
}

export class OpenVehicleNoticeItemDto extends VehicleNoticeResponseDto {
  @ApiProperty({ type: () => OpenVehicleNoticeVehicleDto })
  vehicle!: OpenVehicleNoticeVehicleDto;

  @ApiProperty({
    type: () => OpenVehicleNoticeCustomerDto,
    nullable: true,
    description: 'Customer of the vehicle; null for stock or unassigned ones.',
  })
  customer!: OpenVehicleNoticeCustomerDto | null;

  @ApiProperty({
    type: () => CustomerContactHintDto,
    nullable: true,
    description: 'Customer block; recalls never carry the contact ban.',
  })
  customer_hint!: CustomerContactHintDto | null;

  @ApiProperty({
    type: () => OpenVehicleNoticeOrderDto,
    nullable: true,
    description:
      'Newest open workshop order of the vehicle at the active site, if any',
  })
  open_order!: OpenVehicleNoticeOrderDto | null;

  @ApiProperty({
    type: () => FollowUpEntryResponseDto,
    nullable: true,
    description: 'Latest follow-up entry of this case; null without contact.',
  })
  follow_up!: FollowUpEntryResponseDto | null;
}

export class OpenVehicleNoticeActionDto {
  @ApiProperty({ type: String, nullable: true })
  external_ref!: string | null;

  @ApiProperty({
    enum: [VehicleNoticeType.CAMPAIGN, VehicleNoticeType.RECALL],
    enumName: 'VehicleActionNoticeType',
  })
  type!: 'CAMPAIGN' | 'RECALL';

  @ApiProperty()
  title!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  due_date!: string | null;

  @ApiProperty({ description: 'Vehicles affected: all states.' })
  total!: number;

  @ApiProperty({ description: 'Open and not yet planned.' })
  open!: number;

  @ApiProperty({ description: 'Open with a planned workshop order.' })
  planned!: number;

  @ApiProperty()
  done!: number;

  @ApiProperty()
  dismissed!: number;
}

export class OpenVehicleNoticesResponseDto {
  @ApiProperty({ type: [OpenVehicleNoticeItemDto] })
  data!: OpenVehicleNoticeItemDto[];

  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty({
    type: [OpenVehicleNoticeActionDto],
    description:
      'Counts per action over all states, tenant-scoped. Finished actions are left out unless state is DONE/DISMISSED; capped at 50.',
  })
  actions!: OpenVehicleNoticeActionDto[];

  @ApiProperty({ description: 'Number of actions before the cap.' })
  actions_total!: number;
}

export class VehicleOpenNoticeDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: VehicleNoticeType, enumName: 'VehicleNoticeType' })
  type!: VehicleNoticeType;

  @ApiProperty()
  title!: string;

  @ApiProperty({ type: String, nullable: true })
  body!: string | null;

  @ApiProperty({ type: String, nullable: true })
  external_ref!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  due_date!: string | null;

  @ApiProperty({ enum: VehicleRecordSource, enumName: 'VehicleRecordSource' })
  source!: VehicleRecordSource;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Workshop order that already carries the campaign task.',
  })
  workshop_order_id!: string | null;
}

export class OpenVehicleNoticeMakeDto {
  @ApiProperty({ description: 'Accent-insensitive make key (filter value).' })
  key!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty({ description: 'Open campaigns/recalls for this make.' })
  count!: number;
}

export class OpenVehicleNoticeMakesResponseDto {
  @ApiProperty({ type: [OpenVehicleNoticeMakeDto] })
  data!: OpenVehicleNoticeMakeDto[];
}
