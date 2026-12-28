import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PickerlContactChannel,
  PickerlContactOutcome,
  PickerlNoConsentReason,
} from '@prisma/client';
import { Transform } from 'class-transformer';
import { PhoneConsentChangeDto } from '../../customer-consent/dto/phone-consent-change.dto.js';
import {
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export const PICKERL_CONTACT_NOTE_MAX_LENGTH = 500;

export class RecordPickerlContactDto extends PhoneConsentChangeDto {
  @ApiPropertyOptional({
    enum: PickerlContactChannel,
    default: PickerlContactChannel.PHONE,
  })
  @IsOptional()
  @IsEnum(PickerlContactChannel)
  channel?: PickerlContactChannel;

  @ApiPropertyOptional({ enum: PickerlContactOutcome })
  @IsOptional()
  @IsEnum(PickerlContactOutcome)
  outcome?: PickerlContactOutcome;

  @ApiPropertyOptional({
    description: 'Contact timestamp (ISO-8601). Defaults to server now.',
  })
  @IsOptional()
  @IsISO8601()
  contacted_at?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Due month (YYYY-MM) this contact refers to. Defaults to current due_month.',
    example: '2026-03',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}$/, {
    message: 'due_month must be in YYYY-MM format.',
  })
  due_month?: string | null;

  @ApiPropertyOptional({
    enum: PickerlNoConsentReason,
    description:
      'Required when logging a PHONE contact for a customer without active PHONE consent.',
  })
  @IsOptional()
  @IsEnum(PickerlNoConsentReason)
  no_consent_reason?: PickerlNoConsentReason;

  @ApiPropertyOptional({
    maxLength: PICKERL_CONTACT_NOTE_MAX_LENGTH,
    description: 'Free-text note (trimmed; empty counts as none).',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(PICKERL_CONTACT_NOTE_MAX_LENGTH)
  note?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Follow-up day (YYYY-MM-DD, Vienna calendar). Left out keeps the open follow-up, null removes it. A new day must not be in the past.',
    example: '2026-12-15',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'follow_up_on must be in YYYY-MM-DD format.',
  })
  follow_up_on?: string | null;
}

export class PickerlContactHistoryEntryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  contacted_at!: string;

  @ApiProperty({ enum: PickerlContactChannel })
  channel!: PickerlContactChannel;

  @ApiProperty({ enum: PickerlContactOutcome, nullable: true })
  outcome!: PickerlContactOutcome | null;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, nullable: true })
  follow_up_on!: string | null;

  @ApiProperty({ type: String, nullable: true })
  actor_name!: string | null;
}

export class PickerlContactHistoryResponseDto {
  @ApiProperty({ type: [PickerlContactHistoryEntryDto] })
  data!: PickerlContactHistoryEntryDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Follow-up day of the current due month that is still open.',
  })
  open_follow_up_on!: string | null;
}

export class PickerlContactLogResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  vehicle_id!: string;

  @ApiProperty({ type: String, nullable: true })
  customer_id!: string | null;

  @ApiProperty({ type: String, nullable: true })
  due_month!: string | null;

  @ApiProperty()
  contacted_at!: string;

  @ApiProperty({ enum: PickerlContactChannel })
  channel!: PickerlContactChannel;

  @ApiProperty({ enum: PickerlContactOutcome, nullable: true })
  outcome!: PickerlContactOutcome | null;

  @ApiProperty({ enum: PickerlNoConsentReason, nullable: true })
  no_consent_reason!: PickerlNoConsentReason | null;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, nullable: true })
  follow_up_on!: string | null;

  @ApiProperty({ type: String, nullable: true })
  actor_member_id!: string | null;

  @ApiProperty({ type: String, nullable: true })
  actor_name!: string | null;

  @ApiProperty()
  phone_consent_allowed!: boolean;
}
