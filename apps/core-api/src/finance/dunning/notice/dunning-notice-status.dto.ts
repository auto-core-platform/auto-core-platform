import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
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

  @ApiPropertyOptional({
    enum: ['APPROVED'],
    description:
      'Undo of an approval: fails with 409 once the notice was marked sent.',
  })
  @IsOptional()
  @IsIn(['APPROVED'])
  expectedStatus?: 'APPROVED';
}

/** History of one customer or one invoice, or the latest notices of the tenant. */
export class DunningNoticeHistoryQueryDto {
  @ApiPropertyOptional({
    description: 'Without customerId, invoiceId or recent=true: 400.',
    format: 'uuid',
  })
  @ValidateIf(
    (query: DunningNoticeHistoryQueryDto) =>
      query.customerId !== undefined ||
      (query.invoiceId === undefined && query.recent !== 'true'),
  )
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(
    (query: DunningNoticeHistoryQueryDto) => query.invoiceId !== undefined,
  )
  @IsUUID()
  invoiceId?: string;

  @ApiPropertyOptional({
    enum: ['true'],
    description: 'Latest notices of all customers (work list of the page).',
  })
  @IsOptional()
  @IsIn(['true'])
  recent?: 'true';
}

export class DunningNoticeRecordDto extends DunningNoticeDto {
  @ApiProperty({ description: 'As printed on the letter.' })
  customerName!: string;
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
