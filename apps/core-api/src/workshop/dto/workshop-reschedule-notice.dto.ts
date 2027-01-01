import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import {
  ApiFurtherPhones,
  type CustomerPhoneNumberDto,
} from '../../customer/dto/customer-phone-number.dto.js';
import {
  RESCHEDULE_NOTICE_DECISIONS,
  type RescheduleNoticeDecision,
} from '../workshop-reschedule-notice.helpers.js';
import {
  RESCHEDULE_NOTICE_EMAIL_BLOCKS,
  type RescheduleNoticeEmailBlock,
} from '../workshop-reschedule-notice.email.js';

export class RecordRescheduleNoticeDto {
  @ApiProperty({
    enum: RESCHEDULE_NOTICE_DECISIONS,
    description:
      'How the customer is told about the moved appointment: an email is queued, the advisor calls, or no notice is needed.',
  })
  @IsIn(RESCHEDULE_NOTICE_DECISIONS)
  decision!: RescheduleNoticeDecision;
}

/** What "Kunde informieren" shows; only `pending` is set when there is nothing left to tell (AUT-4147). */
export class WorkshopRescheduleNoticeStatusDto {
  @ApiProperty()
  pending!: boolean;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  previousStartAt?: string;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  newStartAt?: string;

  @ApiPropertyOptional({ type: String })
  timeZone?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  phone?: string | null;

  @ApiFurtherPhones()
  further_phones?: CustomerPhoneNumberDto[];

  @ApiPropertyOptional({ type: String, nullable: true })
  email?: string | null;

  @ApiPropertyOptional({
    enum: RESCHEDULE_NOTICE_EMAIL_BLOCKS,
    nullable: true,
    description: 'Why no email can be sent; null when it can.',
  })
  emailBlock?: RescheduleNoticeEmailBlock | null;
}
