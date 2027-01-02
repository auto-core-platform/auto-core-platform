import { CustomerHistoryMetaDto } from '../../customer/dto/customer-detail-response.dto.js';
import { VehicleOpenNoticeDto } from './vehicle-notice.dto.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PickerlContactChannel,
  PickerlContactOutcome,
  VehicleInventoryRole,
} from '@prisma/client';
import { PaginationMetaDto } from '../../common/dto/paginated-response.dto.js';
import { LegacyIdDto } from '../../common/dto/legacy-id.dto.js';
import { CustomerContactHintDto } from '../../customer-consent/dto/customer-contact-hint.dto.js';
import { CustomerResponseDto } from '../../customer/dto/customer-response.dto.js';
import { DryRunMetaDto } from '../../dry-run/dto/dry-run-response.dto.js';
import { PickerlDueDto } from './pickerl-due.dto.js';
import { PickerlHiddenDto } from './pickerl-hide.dto.js';
import {
  VehicleOpenDueDateDto,
  VehiclePartyResponseDto,
} from './vehicle-party.dto.js';
import {
  PHONE_CONTACT_STATES,
  type PhoneContactState,
} from '../../customer-consent/phone-call-permission.js';
import { VehicleMileageReadingDto } from './vehicle-mileage.dto.js';
import { ClearedCustomFieldDto } from './cleared-custom-field.dto.js';

export class OpenPickerlOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  order_number!: string;

  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  site_id!: string | null;

  @ApiProperty({ nullable: true, type: String })
  site_name!: string | null;

  @ApiProperty({
    description: "True when the order belongs to the caller's active site.",
  })
  is_active_site!: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Planned start; null while the order has no appointment.',
  })
  scheduled_start_at!: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  pickerl_task_id?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  pickerl_task_status?: string | null;
}

export class VehicleOtherCustomerDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ description: 'Held the vehicle before the current holder.' })
  previous_owner!: boolean;

  @ApiProperty({
    description: 'Is a party of the vehicle today, e.g. payer or leasing.',
  })
  current_party!: boolean;
}

export class VehicleResponseDto extends DryRunMetaDto {
  @ApiPropertyOptional({
    type: () => [ClearedCustomFieldDto],
    description:
      'Only on an update that changed the owner: the custom fields it cleared.',
  })
  cleared_custom_fields?: ClearedCustomFieldDto[];

  @ApiProperty({ type: () => [LegacyIdDto], required: false, readOnly: true })
  legacy_ids?: LegacyIdDto[];

  @ApiProperty({
    type: () => OpenPickerlOrderDto,
    required: false,
    nullable: true,
  })
  open_pickerl_order?: OpenPickerlOrderDto | null;

  @ApiProperty()
  id!: string;

  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty()
  year!: number;

  @ApiProperty({ type: String, required: false, nullable: true })
  engine_code?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  vin?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  plate?: string | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  make_brand_id?: number | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  hsn?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  tsn?: string | null;

  @ApiProperty({
    type: Object,
    additionalProperties: true,
    required: false,
    nullable: true,
  })
  identity_keys?: Record<string, unknown> | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  identity_input_fingerprint?: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    nullable: true,
  })
  identity_resolved_at?: Date | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  vehicle_type?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  national_code?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  fuel_type?: string | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  power_kw?: number | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  customer_id?: string | null;

  @ApiProperty({
    type: String,
    format: 'date',
    required: false,
    nullable: true,
  })
  first_registration_date?: string | Date | null;

  @ApiProperty({
    type: [String],
    required: false,
    description:
      'Non-blocking hints after create or update, e.g. FIRST_REGISTRATION_BEFORE_PRODUCTION_YEAR.',
  })
  warnings?: string[];

  @ApiProperty({ type: Number, required: false, nullable: true })
  mileage?: number | null;

  @ApiPropertyOptional({
    type: () => VehicleMileageReadingDto,
    nullable: true,
    description: 'Detail only: the mileage with date and origin.',
  })
  mileage_reading?: VehicleMileageReadingDto | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  color?: string | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  co2_wltp_g_km?: number | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  co2_nedc_g_km?: number | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  typenschein_no?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  nova_class?: string | null;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Pickerl due every year (AUT-3664).',
  })
  pickerl_annual?: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    required: false,
    description: 'Set while the vehicle is decommissioned.',
  })
  decommissioned_at?: Date | null;

  @ApiProperty({
    enum: ['SCRAPPED', 'EXPORTED', 'SOLD'],
    nullable: true,
    required: false,
  })
  decommission_reason?: 'SCRAPPED' | 'EXPORTED' | 'SOLD' | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  emission_class?: string | null;

  @ApiProperty({
    type: () => CustomerResponseDto,
    required: false,
    nullable: true,
  })
  customer?: CustomerResponseDto | null;

  @ApiProperty({
    enum: VehicleInventoryRole,
    required: false,
    nullable: true,
    description:
      'CUSTOMER, or dealer stock (USED/NEW/DEMO). Null when the stock location is outside the caller sites.',
  })
  inventory_role?: VehicleInventoryRole | null;

  @ApiProperty({ type: () => PickerlDueDto, required: false })
  pickerl_due?: PickerlDueDto;

  @ApiProperty({
    type: () => [VehicleOtherCustomerDto],
    required: false,
    description:
      'Detail only: customers other than the holder on documents of this vehicle.',
  })
  other_customers?: VehicleOtherCustomerDto[];

  @ApiProperty({
    type: () => [VehiclePartyResponseDto],
    required: false,
    description:
      'Detail only: parties active today, each with role and customer.',
  })
  parties?: VehiclePartyResponseDto[];

  @ApiProperty({
    type: () => [VehicleOpenDueDateDto],
    required: false,
    description:
      'Detail only: open service-due notices, soonest first (read only).',
  })
  open_due_dates?: VehicleOpenDueDateDto[];

  @ApiProperty({
    type: () => [VehicleOpenNoticeDto],
    required: false,
    description:
      'Detail only: open campaigns, recalls, remarks and warnings for the intake banner.',
  })
  open_notices?: VehicleOpenNoticeDto[];

  @ApiProperty({
    required: false,
    type: () => CustomerHistoryMetaDto,
    description: 'Detail only: paging of the workshop order history.',
  })
  workshop_orders_meta?: CustomerHistoryMetaDto;

  @ApiProperty({
    required: false,
    type: () => CustomerHistoryMetaDto,
    description: 'Detail only: paging of the invoice history.',
  })
  invoices_meta?: CustomerHistoryMetaDto;

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    nullable: true,
  })
  last_contacted_at?: string | null;

  @ApiProperty({ enum: PickerlContactChannel, required: false, nullable: true })
  last_contact_channel?: PickerlContactChannel | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  last_contact_by?: string | null;

  @ApiProperty({ enum: PickerlContactOutcome, required: false, nullable: true })
  last_contact_outcome?: PickerlContactOutcome | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  last_contact_note?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Follow-up day (YYYY-MM-DD) of the latest contact.',
  })
  follow_up_on?: string | null;

  @ApiProperty({ type: Boolean, required: false })
  phone_consent_allowed?: boolean;

  @ApiProperty({
    enum: PHONE_CONTACT_STATES,
    required: false,
    description: 'UNKNOWN: never asked. BLOCKED: objected or restricted.',
  })
  phone_contact?: PhoneContactState;

  @ApiProperty({
    type: () => CustomerContactHintDto,
    nullable: true,
    required: false,
  })
  customer_hint?: CustomerContactHintDto | null;

  @ApiProperty({
    type: () => PickerlHiddenDto,
    required: false,
    nullable: true,
    description: 'Set when the vehicle is hidden from the Pickerl due list.',
  })
  pickerl_hidden?: PickerlHiddenDto | null;

  @ApiProperty({
    type: Object,
    additionalProperties: true,
    required: false,
  })
  custom_fields?: Record<string, unknown>;
}

export class VehicleListItemDto extends VehicleResponseDto {}

export class VehiclePaginatedResponseDto {
  @ApiProperty({ type: [VehicleListItemDto] })
  data!: VehicleListItemDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
