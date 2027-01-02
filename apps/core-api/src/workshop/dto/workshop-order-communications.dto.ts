import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const WORKSHOP_COMMUNICATION_KINDS = [
  'ESTIMATE_EMAIL',
  'ESTIMATE_HANDOVER',
  'READY_EMAIL',
  'READY_PHONE',
  'RESCHEDULE_EMAIL',
  'RESCHEDULE_PHONE',
  'RESCHEDULE_NOT_NEEDED',
  'APPOINTMENT_CONFIRMATION_EMAIL',
  'ESTIMATE_APPROVAL',
  'ESTIMATE_APPROVAL_REVOKED',
  'ESTIMATE_WITHDRAWN',
  'ESTIMATE_CONFIRMATION_EMAIL',
  'ESTIMATE_CONFIRMATION_SKIPPED',
  'OVERRUN_DETECTED',
  'OVERRUN_NOTIFICATION',
  'CUSTOMER_REACHED',
  'CUSTOMER_NOT_REACHED',
  'PICKUP_DELAY_EMAIL',
] as const;
export type WorkshopCommunicationKind =
  (typeof WORKSHOP_COMMUNICATION_KINDS)[number];

export const WORKSHOP_COMMUNICATION_CHANNELS = [
  'EMAIL',
  'LINK',
  'ADVISOR_RECORDED',
  'PHONE',
  'IN_PERSON',
  'AUTOSIGN',
] as const;
export type WorkshopCommunicationChannel =
  (typeof WORKSHOP_COMMUNICATION_CHANNELS)[number];

/** What the customer-facing timeline shows for an estimate email. PENDING and SENDING both read as QUEUED. */
export const WORKSHOP_COMMUNICATION_STATUSES = [
  'QUEUED',
  'SENT',
  'FAILED',
  'SUPPRESSED',
] as const;
export type WorkshopCommunicationStatus =
  (typeof WORKSHOP_COMMUNICATION_STATUSES)[number];

export const WORKSHOP_COMMUNICATION_DECISIONS = [
  'APPROVED',
  'DECLINED',
] as const;
export type WorkshopCommunicationDecision =
  (typeof WORKSHOP_COMMUNICATION_DECISIONS)[number];

export class WorkshopOrderCommunicationDto {
  @ApiProperty({
    description:
      'Outbox row id for an estimate or confirmation email, audit row id for a skipped confirmation, approval id for a customer decision, version id for a handover without email, overrun record id for an overrun notice.',
  })
  id!: string;

  @ApiProperty({ enum: WORKSHOP_COMMUNICATION_KINDS })
  kind!: WorkshopCommunicationKind;

  @ApiProperty({
    enum: WORKSHOP_COMMUNICATION_CHANNELS,
    nullable: true,
    description:
      'How the customer answered or was told. Null for an overrun detection.',
  })
  channel!: WorkshopCommunicationChannel | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Estimate version the entry is about.',
  })
  version!: number | null;

  @ApiProperty({ type: String, format: 'date-time' })
  occurred_at!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    enum: WORKSHOP_COMMUNICATION_STATUSES,
    description: 'Delivery state. Set for emails only.',
  })
  status!: WorkshopCommunicationStatus | null;

  @ApiProperty({
    type: String,
    nullable: true,
    enum: WORKSHOP_COMMUNICATION_DECISIONS,
    description: 'The customer decision. Set for an approval only.',
  })
  decision!: WorkshopCommunicationDecision | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Name of the advisor who sent the estimate version or recorded the phone call. Set for an estimate handover and a phone ready notice; null when unknown.',
  })
  actor_name!: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Who decided: the name typed on the device at the counter, or recorded with a phone approval.',
  })
  customer_name?: string | null;

  @ApiPropertyOptional({
    description: 'Agreed on a version that was never sent (AUT-4737).',
  })
  without_send?: boolean;
}

export class WorkshopOrderCommunicationsResponseDto {
  @ApiProperty({ type: [WorkshopOrderCommunicationDto] })
  data!: WorkshopOrderCommunicationDto[];
}
