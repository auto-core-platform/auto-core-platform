import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { READY_EMAIL_NOTICE_CODES } from '../workshop-order-ready-notice.js';

export class WorkshopReadyEmailNoticeDto {
  @ApiProperty({ enum: READY_EMAIL_NOTICE_CODES })
  code!: (typeof READY_EMAIL_NOTICE_CODES)[number];

  @ApiProperty({
    description:
      'Human-readable reason for advisors when the ready notice is blocked, queued, sent or failed.',
  })
  message!: string;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    format: 'date-time',
    description:
      'When an advisor told the customer by phone that the car is ready. Set means the blocked hint is resolved.',
  })
  phone_informed_at?: string | null;
}
