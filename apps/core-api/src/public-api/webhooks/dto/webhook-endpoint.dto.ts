import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  Max,
  Min,
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import {
  WEBHOOK_DISABLED_REASONS,
  type WebhookDisabledReason,
} from '../webhook-delivery.policy.js';
import {
  WEBHOOK_SEND_OUTCOMES,
  type WebhookSendOutcome,
} from '../webhook-sender.service.js';

export const WEBHOOK_ENDPOINT_STATUSES = ['ACTIVE', 'REVOKED'] as const;
export type WebhookEndpointStatus = (typeof WEBHOOK_ENDPOINT_STATUSES)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateWebhookEndpointDto {
  @ApiProperty({ maxLength: 120 })
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  name!: string;

  @ApiProperty({
    maxLength: 2048,
    example: 'https://partner.example.com/hooks',
    description:
      'HTTPS URL on port 443. Private and local targets are refused.',
  })
  @Transform(trim)
  @IsString()
  @Length(1, 2048)
  url!: string;

  @ApiPropertyOptional({
    isArray: true,
    type: String,
    description:
      'Event type filters from `GET /webhook-event-types` (wildcards only over known types). Empty or omitted means all events. Unknown types are refused with `WEBHOOK_EVENT_TYPE_UNKNOWN`.',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(50)
  @Matches(/^[a-z0-9][a-z0-9_.*-]{0,99}$/, { each: true })
  eventTypes?: string[];
}

export class RotateWebhookSecretDto {
  @ApiPropertyOptional({
    description:
      'Required while the previous secret is still accepted: confirms that it stops working now. Without it the rotation is refused with `WEBHOOK_SECRET_LIMIT_REACHED`.',
  })
  @IsOptional()
  @IsBoolean()
  invalidatePreviousSecret?: boolean;
}

export class WebhookEndpointResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  url!: string;

  @ApiProperty({ isArray: true, type: String })
  eventTypes!: string[];

  @ApiProperty({
    isArray: true,
    type: String,
    description:
      'Stored event type filters that match no known event type. Such an endpoint never receives them.',
  })
  unknownEventTypes!: string[];

  @ApiProperty()
  enabled!: boolean;

  @ApiProperty({ enum: WEBHOOK_ENDPOINT_STATUSES })
  status!: WebhookEndpointStatus;

  @ApiProperty({
    description:
      'True while the previous secret is still accepted after a rotation.',
  })
  previousSecretActive!: boolean;

  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description:
      'Until when the previous secret is still accepted. Null when only one secret is active.',
  })
  previousSecretExpiresAt!: Date | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ nullable: true, type: String })
  createdByEmail!: string | null;

  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  secretRotatedAt!: Date | null;

  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  revokedAt!: Date | null;

  @ApiProperty({
    enum: WEBHOOK_DISABLED_REASONS,
    nullable: true,
    description: 'Set when the endpoint was switched off automatically.',
  })
  disabledReason!: WebhookDisabledReason | null;

  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  disabledAt!: Date | null;
}

export class WebhookEndpointListItemDto extends WebhookEndpointResponseDto {
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description: 'Time of the most recent successful delivery.',
  })
  lastDeliveredAt!: Date | null;

  @ApiProperty({
    description: 'Deliveries waiting for a first or next attempt.',
  })
  pendingCount!: number;

  @ApiProperty({ description: 'Dead-lettered (failed) deliveries.' })
  deadCount!: number;
}

export class WebhookEventTypeDto {
  @ApiProperty({ example: 'workshop_order.ready.v1' })
  type!: string;
}

export class WebhookEventTypeListResponseDto {
  @ApiProperty({ type: [WebhookEventTypeDto] })
  data!: WebhookEventTypeDto[];
}

export class WebhookEndpointListResponseDto {
  @ApiProperty({ type: [WebhookEndpointListItemDto] })
  data!: WebhookEndpointListItemDto[];
}

export class WebhookEndpointWithSecretResponseDto extends WebhookEndpointResponseDto {
  @ApiProperty({
    description:
      'Signing secret (`whsec_...`). Shown once, at create and rotate. It cannot be read again.',
  })
  secret!: string;
}

export class WebhookTestPingResponseDto {
  @ApiProperty()
  delivered!: boolean;

  @ApiProperty({ enum: WEBHOOK_SEND_OUTCOMES })
  outcome!: WebhookSendOutcome;

  @ApiProperty({ nullable: true, type: Number })
  statusCode!: number | null;
}

export const WEBHOOK_DELIVERY_STATUSES = [
  'PENDING',
  'DELIVERED',
  'DEAD',
] as const;
export type WebhookDeliveryStatusValue =
  (typeof WEBHOOK_DELIVERY_STATUSES)[number];

export class ListWebhookDeliveriesQueryDto {
  @ApiPropertyOptional({ enum: WEBHOOK_DELIVERY_STATUSES })
  @IsOptional()
  @IsEnum(WEBHOOK_DELIVERY_STATUSES)
  status?: WebhookDeliveryStatusValue;

  @ApiPropertyOptional({
    description:
      'Keyset cursor: only deliveries with a lower sequence (decimal string). Use `nextCursor` of the previous page.',
  })
  @IsOptional()
  @Matches(/^\d{1,18}$/)
  beforeSequence?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class WebhookDeliveryResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  eventId!: string;

  @ApiProperty({ description: 'Domain event sequence (decimal string).' })
  sequence!: string;

  @ApiProperty()
  eventType!: string;

  @ApiProperty({ enum: WEBHOOK_DELIVERY_STATUSES })
  status!: WebhookDeliveryStatusValue;

  @ApiProperty()
  attempts!: number;

  @ApiProperty({ format: 'date-time' })
  nextAttemptAt!: Date;

  @ApiProperty({ nullable: true, type: String })
  lastOutcome!: string | null;

  @ApiProperty({ nullable: true, type: Number })
  lastStatusCode!: number | null;

  @ApiProperty({ nullable: true, type: String })
  deadReason!: string | null;

  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  deliveredAt!: Date | null;
}

export class WebhookDeliveryListResponseDto {
  @ApiProperty({ type: [WebhookDeliveryResponseDto] })
  data!: WebhookDeliveryResponseDto[];

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Pass as `beforeSequence` for the next page. Null on the last page.',
  })
  nextCursor!: string | null;
}

export class ReplayWebhookDeliveriesDto {
  @ApiProperty({
    example: '120',
    description: 'First domain event sequence to replay (decimal string).',
  })
  @Matches(/^\d{1,18}$/)
  fromSequence!: string;
}

export class WebhookReplayResponseDto {
  @ApiProperty({ description: 'Deliveries created for events that had none.' })
  created!: number;

  @ApiProperty({ description: 'Dead-lettered deliveries queued again.' })
  requeued!: number;

  @ApiProperty({
    description: 'Deliveries that were already delivered and are left alone.',
  })
  alreadyDelivered!: number;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Set when more events follow: replay again from this sequence. Null when done.',
  })
  nextFromSequence!: string | null;
}
