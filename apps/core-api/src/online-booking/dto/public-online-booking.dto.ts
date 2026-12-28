import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsUUID } from 'class-validator';
import { BookingRetentionPeriodsDto } from './online-booking-retention.dto.js';

export class PublicSlotsQueryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  appointmentTypeId!: string;

  @ApiProperty({ description: 'Range start as an ISO-8601 instant' })
  @IsISO8601()
  from!: string;

  @ApiProperty({
    description: 'Range end as an ISO-8601 instant, at most 8 days after from',
  })
  @IsISO8601()
  to!: string;
}

export class PublicSlotDto {
  @ApiProperty()
  startAt!: string;

  @ApiProperty()
  endAt!: string;

  @ApiPropertyOptional({
    description: 'When to bring the car, if before the start (AUT-4622).',
  })
  bringAt?: string;
}

export class PublicAppointmentTypeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  durationMinutes!: number;
}

export class PublicSlotsResponseDto {
  @ApiProperty()
  timezone!: string;

  @ApiProperty({ type: PublicAppointmentTypeDto })
  appointmentType!: PublicAppointmentTypeDto;

  @ApiProperty({ type: [PublicSlotDto] })
  slots!: PublicSlotDto[];
}

export class PublicSiteProfileDto {
  @ApiProperty({
    description: 'Legal entity name, the sender of the booking mails',
  })
  workshopName!: string;

  @ApiProperty({ description: 'Name of the booked site' })
  siteName!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Privacy notice of the workshop; null when none is maintained',
  })
  privacyNoticeUrl!: string | null;

  @ApiProperty({ nullable: true, type: String })
  addressStreet!: string | null;

  @ApiProperty({ nullable: true, type: String })
  addressZip!: string | null;

  @ApiProperty({ nullable: true, type: String })
  addressCity!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Public workshop phone (legal entity); null when none is maintained',
  })
  phone!: string | null;

  @ApiProperty()
  timezone!: string;

  @ApiProperty({ description: 'Booking horizon in days' })
  maxDaysAhead!: number;

  @ApiProperty({ description: 'Earliest bookable start, hours from now' })
  minLeadHours!: number;

  @ApiProperty({ description: 'How long a verified hold lasts, in hours' })
  holdTtlHours!: number;

  @ApiProperty({
    description:
      'False while no email can be sent: the confirmation code would not reach the customer',
  })
  emailDeliveryAvailable!: boolean;

  @ApiProperty({
    type: BookingRetentionPeriodsDto,
    description: 'Retention periods the privacy notice names (ADR-0041 §9.3)',
  })
  retention!: BookingRetentionPeriodsDto;

  @ApiProperty({ type: [PublicAppointmentTypeDto] })
  appointmentTypes!: PublicAppointmentTypeDto[];
}
