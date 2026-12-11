import { ApiProperty } from '@nestjs/swagger';

export const APPOINTMENT_CONFIRMATION_STATUSES = ['QUEUED', 'SKIPPED'] as const;

export const APPOINTMENT_CONFIRMATION_SKIP_REASONS = [
  'NO_CUSTOMER',
  'EMAIL_MISSING',
  'EMAIL_INVALID',
  'EMAIL_NOT_CONFIRMED',
  'NOT_BUILDABLE',
  'SELLER_INCOMPLETE',
  'CONSENT_BLOCKED',
] as const;

export class WorkshopAppointmentConfirmationDto {
  @ApiProperty({ enum: APPOINTMENT_CONFIRMATION_STATUSES })
  status!: (typeof APPOINTMENT_CONFIRMATION_STATUSES)[number];

  @ApiProperty({
    enum: APPOINTMENT_CONFIRMATION_SKIP_REASONS,
    nullable: true,
    description: 'Why no mail was queued. Null when it was queued.',
  })
  skip_reason!: (typeof APPOINTMENT_CONFIRMATION_SKIP_REASONS)[number] | null;
}
