import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import {
  RESCHEDULE_NOTICE_DECISIONS,
  type RescheduleNoticeDecision,
} from '../workshop-reschedule-notice.helpers.js';

export class RecordRescheduleNoticeDto {
  @ApiProperty({
    enum: RESCHEDULE_NOTICE_DECISIONS,
    description:
      'How the customer is told about the moved appointment: an email is queued, the advisor calls, or no notice is needed.',
  })
  @IsIn(RESCHEDULE_NOTICE_DECISIONS)
  decision!: RescheduleNoticeDecision;
}
