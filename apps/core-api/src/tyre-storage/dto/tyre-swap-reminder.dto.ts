import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsUUID,
} from 'class-validator';

/** One request mails at most this many sets; a bigger due list is sent in several rounds. */
export const TYRE_SWAP_REMINDER_MAX_SETS = 200;

export const TYRE_SWAP_REMINDER_SKIP_REASONS = [
  'NO_EMAIL',
  'NO_CONSENT',
  'NOT_AVAILABLE',
  'SELLER_INCOMPLETE',
  'CUSTOMER_BLOCKED',
  'HAS_APPOINTMENT',
  'RECENTLY_REMINDED',
] as const;
export type TyreSwapReminderSkipReason =
  (typeof TYRE_SWAP_REMINDER_SKIP_REASONS)[number];

export class TyreSwapReminderRequestDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    maxItems: TYRE_SWAP_REMINDER_MAX_SETS,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(TYRE_SWAP_REMINDER_MAX_SETS)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  tyreSetIds!: string[];
}

export class TyreSwapReminderSkippedDto {
  @ApiProperty({ format: 'uuid' })
  tyreSetId!: string;

  @ApiProperty({ enum: TYRE_SWAP_REMINDER_SKIP_REASONS })
  reason!: TyreSwapReminderSkipReason;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'The appointment (HAS_APPOINTMENT) or the last reminder (RECENTLY_REMINDED).',
  })
  date?: string;
}

export class TyreSwapReminderSampleDto {
  @ApiProperty()
  subject!: string;

  @ApiProperty()
  text!: string;
}

export class TyreSwapReminderPreviewResponseDto {
  @ApiProperty({ type: [String], format: 'uuid' })
  sendableIds!: string[];

  @ApiProperty({ description: 'One mail per customer of the sendable sets.' })
  mailCount!: number;

  @ApiProperty({ type: [TyreSwapReminderSkippedDto] })
  skipped!: TyreSwapReminderSkippedDto[];

  @ApiProperty({
    type: TyreSwapReminderSampleDto,
    nullable: true,
    description: 'The first message to be sent; null when none is.',
  })
  sample!: TyreSwapReminderSampleDto | null;
}

export class TyreSwapReminderSendResponseDto {
  @ApiProperty({ type: [String], format: 'uuid' })
  sentIds!: string[];

  @ApiProperty({ description: 'Mails written by this request.' })
  sentCount!: number;

  @ApiProperty({ type: [TyreSwapReminderSkippedDto] })
  skipped!: TyreSwapReminderSkippedDto[];
}
