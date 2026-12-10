import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WorkshopBookingRequestReason } from '@prisma/client';
import {
  IsBoolean,
  IsISO8601,
  IsIn,
  IsOptional,
  IsUUID,
} from 'class-validator';

/** The reasons staff may pick (ADR-0041 §8). `EXPIRED` and `ONLINE_BOOKING_DISABLED` are system reasons. */
export const STAFF_REJECT_REASONS = [
  WorkshopBookingRequestReason.NO_CAPACITY,
  WorkshopBookingRequestReason.SERVICE_NOT_OFFERED,
  WorkshopBookingRequestReason.CONTACT_US,
  WorkshopBookingRequestReason.OTHER,
] as const;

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

  @ApiProperty()
  holdExpiresAt!: string;

  @ApiProperty({ enum: ['MATCHED', 'CANDIDATES', 'NEW'] })
  customerStatus!: 'MATCHED' | 'CANDIDATES' | 'NEW';

  @ApiProperty({ enum: ['KNOWN', 'OTHER_OWNER', 'NEW'] })
  vehicleStatus!: 'KNOWN' | 'OTHER_OWNER' | 'NEW';
}

export class BookingRequestListResponseDto {
  @ApiProperty({ type: [BookingRequestListItemDto] })
  items!: BookingRequestListItemDto[];
}

export class AcceptBookingRequestDto {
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
      'Explicit choice to create a new customer although candidates exist; ignored when customerId is set.',
  })
  @IsOptional()
  @IsBoolean()
  createCustomer?: boolean;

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
}

export class BookingRequestDecisionResponseDto {
  @ApiProperty()
  requestId!: string;

  @ApiProperty({ enum: ['ACCEPTED', 'REJECTED'] })
  status!: 'ACCEPTED' | 'REJECTED';

  @ApiProperty({ nullable: true, type: String })
  orderId!: string | null;
}

export class BookingMatchCustomerDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  firstName!: string;

  @ApiProperty()
  lastName!: string;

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
