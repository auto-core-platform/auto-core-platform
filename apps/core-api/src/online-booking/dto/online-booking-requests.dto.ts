import {
  PAYER_SOURCES,
  type PayerSource,
} from '../../invoices/payer/order-payer.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WorkshopBookingRequestReason } from '@prisma/client';
import { ONLINE_BOOKING_REJECT_NOTE_MAX_LENGTH } from '../online-booking.constants.js';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  AcceptNewCustomerDto,
  AcceptNewVehicleDto,
} from './online-booking-accept-records.dto.js';

/** The reasons staff may pick (ADR-0041 §8). `EXPIRED` and `ONLINE_BOOKING_DISABLED` are system reasons. */
export const STAFF_REJECT_REASONS = [
  WorkshopBookingRequestReason.NO_CAPACITY,
  WorkshopBookingRequestReason.SERVICE_NOT_OFFERED,
  WorkshopBookingRequestReason.CONTACT_US,
  WorkshopBookingRequestReason.OTHER,
] as const;

export class BookingRequestOpenOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ nullable: true, type: String })
  scheduledStartAt!: string | null;

  @ApiProperty({
    description:
      'True when the requested days are free of the live orders of this plate, so a separate appointment can be booked.',
  })
  separateAllowed!: boolean;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Customer of the order.',
  })
  customerName!: string | null;

  @ApiProperty({
    description:
      "AUT-3816: false when neither e-mail nor name of the requester match the order's customer; attaching then needs confirmOtherRequester.",
  })
  requesterMatches!: boolean;
}

export class BookingRequestListItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  customerName!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty()
  plate!: string;

  @ApiProperty({ nullable: true, type: String })
  phone!: string | null;

  @ApiProperty({ nullable: true, type: String })
  vehicleLabel!: string | null;

  @ApiProperty({ nullable: true, type: String })
  message!: string | null;

  @ApiProperty()
  appointmentTypeName!: string;

  @ApiProperty({ nullable: true, type: String })
  bayName!: string | null;

  @ApiProperty()
  slotStartAt!: string;

  @ApiProperty()
  slotEndAt!: string;

  @ApiProperty({
    description:
      'Work length of the reserved window in minutes, without the break it runs over.',
  })
  workMinutes!: number;

  @ApiProperty()
  holdExpiresAt!: string;

  @ApiProperty({ enum: ['MATCHED', 'CANDIDATES', 'NEW'] })
  customerStatus!: 'MATCHED' | 'CANDIDATES' | 'NEW';

  @ApiProperty({ enum: ['KNOWN', 'OTHER_OWNER', 'NEW'] })
  vehicleStatus!: 'KNOWN' | 'OTHER_OWNER' | 'NEW';

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Holder of the requested plate when it is not the matched customer.',
  })
  plateHolderName!: string | null;

  @ApiProperty({
    nullable: true,
    type: BookingRequestOpenOrderDto,
    description:
      'Live workshop order of the requested plate at this site, if any.',
  })
  openOrder!: BookingRequestOpenOrderDto | null;
}

export class BookingRequestListResponseDto {
  @ApiProperty({ type: [BookingRequestListItemDto] })
  items!: BookingRequestListItemDto[];
}

export class BookingRequestSummaryResponseDto {
  @ApiProperty({ description: 'Open requests of the active site.' })
  count!: number;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Soonest hold expiry among the open requests.',
  })
  nextExpiresAt!: string | null;
}

export const BOOKING_REQUEST_HISTORY_STATUSES = [
  'ACCEPTED',
  'REJECTED',
  'EXPIRED',
] as const;

export class BookingRequestHistoryQueryDto {
  @ApiPropertyOptional({ description: 'Name, plate or email.', maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @ApiPropertyOptional({ description: 'Cursor of the previous page.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class BookingRequestHistoryItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  customerName!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty()
  plate!: string;

  @ApiProperty({ nullable: true, type: String })
  vehicleLabel!: string | null;

  @ApiProperty()
  appointmentTypeName!: string;

  @ApiProperty({ nullable: true, type: String })
  slotStartAt!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The start the customer asked for, when staff accepted with another one.',
  })
  requestedStartAt!: string | null;

  @ApiProperty({ enum: BOOKING_REQUEST_HISTORY_STATUSES })
  status!: (typeof BOOKING_REQUEST_HISTORY_STATUSES)[number];

  @ApiProperty({ nullable: true, enum: WorkshopBookingRequestReason })
  reason!: WorkshopBookingRequestReason | null;

  @ApiProperty({ description: 'Sperrvermerk: retention leaves the request' })
  retentionHold!: boolean;

  @ApiProperty({ description: 'Retention removed the personal data' })
  anonymized!: boolean;

  @ApiProperty({
    description: 'Decision time; the hold expiry for a lapsed hold.',
  })
  decidedAt!: string;

  @ApiProperty({ nullable: true, type: String })
  orderId!: string | null;

  @ApiProperty({ nullable: true, type: String })
  orderNumber!: string | null;

  @ApiProperty({
    description:
      'AUT-2713: true when the request was added to an existing order; its slot was released.',
  })
  attached!: boolean;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Staff user who accepted or rejected; null for lapsed holds.',
  })
  decidedByName!: string | null;
}

export class BookingRequestHistoryResponseDto {
  @ApiProperty({ type: [BookingRequestHistoryItemDto] })
  items!: BookingRequestHistoryItemDto[];

  @ApiProperty({ nullable: true, type: String })
  nextCursor!: string | null;

  @ApiProperty({ description: 'Requests that lapsed since Monday 00:00 UTC.' })
  expiredThisWeek!: number;
}

export class AcceptBookingRequestDto {
  @ApiPropertyOptional({
    description: 'AUT-4622: books a quarter hour that is already full.',
  })
  @IsOptional()
  @IsBoolean()
  allowBringOverLimit?: boolean;

  @ApiPropertyOptional({
    description: 'AUT-4622: when the car is brought, if the slot was full.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  bringAt?: string;

  @ApiPropertyOptional({
    description:
      'Existing customer; matched by email. Without it, a phone or name + plate match answers 409 with candidates, otherwise a customer is created.',
  })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({
    description: 'Existing vehicle; matched by plate or created when omitted.',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({
    description:
      'Live order of the requested plate to attach the request to instead of scheduling a new order: the request is closed as accepted, its wish is appended to the order notes and the hold is released.',
  })
  @IsOptional()
  @IsUUID()
  attachToOrderId?: string;

  @ApiPropertyOptional({
    description:
      "AUT-3816: required with attachToOrderId when the requester is not the order's customer.",
  })
  @IsOptional()
  @IsBoolean()
  confirmOtherRequester?: boolean;

  @ApiPropertyOptional({
    description:
      'Explicit choice to create a new customer although an e-mail match or candidates exist; ignored when customerId is set.',
  })
  @IsOptional()
  @IsBoolean()
  createCustomer?: boolean;

  @ApiPropertyOptional({
    description:
      'A new customer is created as a company (the requested name becomes the company name); ignored when customerId is set.',
  })
  @IsOptional()
  @IsBoolean()
  newCustomerCompany?: boolean;

  @ApiPropertyOptional({
    type: AcceptNewCustomerDto,
    description:
      'AUT-3807: corrected values of a new customer; ignored when customerId is set or an existing customer matches.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => AcceptNewCustomerDto)
  newCustomer?: AcceptNewCustomerDto;

  @ApiPropertyOptional({
    type: AcceptNewVehicleDto,
    description:
      'AUT-3807: corrected values of a new vehicle; ignored when vehicleId is set.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => AcceptNewVehicleDto)
  newVehicle?: AcceptNewVehicleDto;

  @ApiPropertyOptional({
    description:
      "AUT-3778: overwrite the existing customer's phone with the requested one. Needs customer.update; ignored when attaching or creating a customer.",
  })
  @IsOptional()
  @IsBoolean()
  savePhoneToCustomer?: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Other bay than the reserved one (AUT-1887). Must be a free, active bay of the site.',
  })
  @IsOptional()
  @IsUUID()
  bayId?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'Other start than the reserved one; requires scheduledEndAt. The order and the confirmation mail use this window.',
  })
  @IsOptional()
  @IsISO8601()
  scheduledStartAt?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Other end than the reserved one; requires scheduledStartAt.',
  })
  @IsOptional()
  @IsISO8601()
  scheduledEndAt?: string;
}

export class RejectBookingRequestDto {
  @ApiProperty({ enum: STAFF_REJECT_REASONS })
  @IsIn(STAFF_REJECT_REASONS)
  reason!: (typeof STAFF_REJECT_REASONS)[number];

  @ApiPropertyOptional({
    maxLength: ONLINE_BOOKING_REJECT_NOTE_MAX_LENGTH,
    description:
      'Message to the customer, trimmed. Required when reason is OTHER.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(ONLINE_BOOKING_REJECT_NOTE_MAX_LENGTH)
  note?: string;
}

export class BookingRequestDecisionResponseDto {
  @ApiProperty()
  requestId!: string;

  @ApiProperty({ enum: ['ACCEPTED', 'REJECTED'] })
  status!: 'ACCEPTED' | 'REJECTED';

  @ApiProperty({ nullable: true, type: String })
  orderId!: string | null;

  @ApiProperty({ nullable: true, type: String })
  orderNumber!: string | null;

  @ApiProperty({
    enum: PAYER_SOURCES,
    required: false,
    description: 'Payer of the newly created order: where it came from.',
  })
  billToSource?: PayerSource;
}

export class BookingMatchCustomerDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  firstName!: string;

  @ApiProperty()
  lastName!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Company name of a business customer.',
  })
  companyName!: string | null;

  @ApiProperty({ nullable: true, type: String })
  email!: string | null;

  @ApiProperty({ nullable: true, type: String })
  phone!: string | null;

  @ApiProperty()
  blockLevel!: string;
}

export class BookingMatchVehicleDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ nullable: true, type: String })
  plate!: string | null;

  @ApiProperty({ nullable: true, type: String })
  label!: string | null;

  @ApiProperty({ nullable: true, type: String })
  customerId!: string | null;

  @ApiProperty({ nullable: true, type: String })
  ownerName!: string | null;
}

export class BookingRequestMatchResponseDto {
  @ApiProperty({ enum: ['MATCHED', 'CANDIDATES', 'NEW'] })
  customerStatus!: 'MATCHED' | 'CANDIDATES' | 'NEW';

  @ApiProperty({ nullable: true, type: BookingMatchCustomerDto })
  customer!: BookingMatchCustomerDto | null;

  @ApiProperty({ type: [BookingMatchCustomerDto] })
  candidates!: BookingMatchCustomerDto[];

  @ApiProperty({ enum: ['KNOWN', 'OTHER_OWNER', 'NEW'] })
  vehicleStatus!: 'KNOWN' | 'OTHER_OWNER' | 'NEW';

  @ApiProperty({ nullable: true, type: BookingMatchVehicleDto })
  vehicle!: BookingMatchVehicleDto | null;
}
