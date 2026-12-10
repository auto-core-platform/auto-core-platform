import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WorkshopBookingRequestReason } from '@prisma/client';
import { IsISO8601, IsIn, IsOptional, IsUUID } from 'class-validator';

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

  @ApiProperty()
  holdExpiresAt!: string;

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
      'Live order of the requested plate to attach the request to instead of scheduling a new order: the request is closed as accepted, its wish is appended to the order notes and the hold is released.',
  })
  @IsOptional()
  @IsUUID()
  attachToOrderId?: string;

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
