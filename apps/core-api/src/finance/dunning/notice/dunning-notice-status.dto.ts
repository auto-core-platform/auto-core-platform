import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsNotEmpty,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { DunningSendChannel } from '@prisma/client';
import { DunningNoticeDto } from './dunning-notice.dto.js';

export const DUNNING_NOTICE_STATUSES = [
  'APPROVED',
  'SENT',
  'CANCELLED',
] as const;
export type DunningNoticeStatus = (typeof DUNNING_NOTICE_STATUSES)[number];

export class SendDunningNoticeDto {
  @ApiProperty({ enum: DunningSendChannel })
  @IsEnum(DunningSendChannel)
  channel!: DunningSendChannel;
}

export class CancelDunningNoticeDto {
  @ApiProperty({ maxLength: 500 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

/** History of one customer or one invoice; one of the two is required. */
export class DunningNoticeHistoryQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(
    (query: DunningNoticeHistoryQueryDto) =>
      query.customerId !== undefined || query.invoiceId === undefined,
  )
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(
    (query: DunningNoticeHistoryQueryDto) => query.invoiceId !== undefined,
  )
  @IsUUID()
  invoiceId?: string;
}

export class DunningNoticeRecordDto extends DunningNoticeDto {
  @ApiProperty({ enum: DUNNING_NOTICE_STATUSES })
  status!: DunningNoticeStatus;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  sentAt!: string | null;
  @ApiProperty({ nullable: true, enum: DunningSendChannel })
  sentChannel!: DunningSendChannel | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  cancelledAt!: string | null;
  @ApiProperty({ nullable: true, type: String })
  cancelReason!: string | null;
}
