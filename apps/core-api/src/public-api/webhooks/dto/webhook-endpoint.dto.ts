import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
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
    description: 'Event type filters. Empty or omitted means all events.',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(50)
  @Matches(/^[a-z0-9][a-z0-9_.*-]{0,99}$/, { each: true })
  eventTypes?: string[];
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

  @ApiProperty()
  enabled!: boolean;

  @ApiProperty({ enum: WEBHOOK_ENDPOINT_STATUSES })
  status!: WebhookEndpointStatus;

  @ApiProperty({
    description:
      'True while the previous secret is still accepted after a rotation.',
  })
  previousSecretActive!: boolean;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ nullable: true, type: String })
  createdByEmail!: string | null;

  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  secretRotatedAt!: Date | null;

  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  revokedAt!: Date | null;
}

export class WebhookEndpointListResponseDto {
  @ApiProperty({ type: [WebhookEndpointResponseDto] })
  data!: WebhookEndpointResponseDto[];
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
