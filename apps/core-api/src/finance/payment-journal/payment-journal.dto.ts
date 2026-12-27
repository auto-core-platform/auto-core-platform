import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentMethod, PayoutWay } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { GLOBAL_LIST_LIMIT_MAX } from '../../common/list-cursor/index.js';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';
import {
  IsCalendarDate,
  IsNotBeforeDate,
} from '../../common/validation/calendar-date.js';
import {
  JOURNAL_DATE_BASES,
  type JournalDateBasis,
  type JournalEntryKind,
} from './payment-journal-entries.js';

const METHODS = Object.values(PaymentMethod);
const ENTRY_KINDS: JournalEntryKind[] = ['PAYMENT', 'REVERSAL'];

export class PaymentJournalFilterQueryDto {
  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'First day, default today (Vienna).',
  })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  from?: string;

  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'Last day (inclusive), default today (Vienna).',
  })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  @IsNotBeforeDate('from')
  to?: string;

  @ApiPropertyOptional({
    enum: JOURNAL_DATE_BASES,
    description:
      'Which date the period filters: day of recording (default) or value date.',
  })
  @IsOptional()
  @IsIn(JOURNAL_DATE_BASES)
  dateBasis?: JournalDateBasis;

  @ApiPropertyOptional({ enum: METHODS, enumName: 'PaymentMethod' })
  @IsOptional()
  @IsIn(METHODS)
  method?: PaymentMethod;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  siteId?: string;
}

export class ListPaymentJournalQueryDto extends PaymentJournalFilterQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: GLOBAL_LIST_LIMIT_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(GLOBAL_LIST_LIMIT_MAX)
  limit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  cursor?: string;
}

export class PaymentJournalRowDto {
  @ApiProperty({ description: 'Unique per row, also for reversal rows.' })
  id!: string;

  @ApiProperty({ enum: ENTRY_KINDS })
  kind!: JournalEntryKind;

  @ApiProperty({ description: 'Day of the chosen date basis.' })
  date!: string;

  @ApiProperty({ format: 'date-time' })
  recordedAt!: string;

  @ApiProperty()
  valueDate!: string;

  @ApiProperty({ format: 'uuid' })
  invoiceId!: string;

  @ApiProperty({ type: String, nullable: true })
  invoiceNumber!: string | null;

  @ApiProperty()
  customerName!: string;

  @ApiProperty({ type: String, nullable: true })
  siteName!: string | null;

  @ApiProperty({ enum: METHODS, enumName: 'PaymentMethod' })
  method!: PaymentMethod;

  @ApiPropertyOptional({
    enum: PayoutWay,
    enumName: 'PayoutWay',
    nullable: true,
    description:
      'AUT-4490: how a credit payout was paid; null = not recorded (older payouts).',
  })
  payoutWay?: PayoutWay | null;

  @ApiProperty({ description: 'Signed decimal, e.g. "-20.00".' })
  amount!: string;

  @ApiProperty()
  currency!: string;

  @ApiProperty({
    description: 'False for credit offsets, which are not money received.',
  })
  countsAsMoney!: boolean;

  @ApiProperty({ description: 'The payment of this row was reversed later.' })
  reversed!: boolean;

  @ApiProperty({ type: String, nullable: true })
  reference!: string | null;

  @ApiProperty({ type: String, nullable: true })
  receiptNumber!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Who recorded the payment.',
  })
  userName!: string | null;
}

export class ListPaymentJournalResponseDto {
  @ApiProperty({ type: [PaymentJournalRowDto] })
  data!: PaymentJournalRowDto[];

  @ApiProperty({ type: ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}

export class PaymentJournalTotalsDto {
  @ApiProperty()
  currency!: string;

  @ApiProperty()
  cash!: string;

  @ApiProperty()
  card!: string;

  @ApiProperty()
  bankTransfer!: string;

  @ApiProperty()
  payout!: string;

  @ApiProperty({ description: 'Money received less payouts and reversals.' })
  total!: string;

  @ApiProperty({ description: 'Credit offsets, not part of the total.' })
  offset!: string;
}

export class PaymentJournalSiteDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;
}

export class PaymentJournalSummaryDto {
  @ApiProperty()
  from!: string;

  @ApiProperty()
  to!: string;

  @ApiProperty()
  entryCount!: number;

  @ApiProperty({ type: [PaymentJournalTotalsDto] })
  totals!: PaymentJournalTotalsDto[];

  @ApiProperty({
    type: [PaymentJournalSiteDto],
    description: 'Sites the caller may filter on.',
  })
  sites!: PaymentJournalSiteDto[];
}
