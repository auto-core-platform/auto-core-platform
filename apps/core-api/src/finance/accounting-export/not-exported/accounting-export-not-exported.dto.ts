import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsUUID, Matches } from 'class-validator';
import { IsCalendarDate } from '../../../common/validation/calendar-date.js';
import {
  NOT_EXPORTED_KINDS,
  type NotExportedKind,
} from './not-exported-kinds.js';

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export class NotExportedSummaryQueryDto {
  @ApiProperty()
  @IsUUID()
  legalEntityId!: string;

  @ApiProperty({ example: '2026-01-01' })
  @IsCalendarDate('EXPORT_INVALID_RANGE')
  dateFrom!: string;

  @ApiProperty({ example: '2026-01-31' })
  @IsCalendarDate('EXPORT_INVALID_RANGE')
  dateTo!: string;
}

export class NotExportedTargetDto {
  @ApiProperty()
  @IsUUID()
  legalEntityId!: string;

  @ApiProperty({ example: '2026-01' })
  @Matches(MONTH_PATTERN)
  month!: string;

  @ApiProperty({ enum: NOT_EXPORTED_KINDS })
  @IsIn(NOT_EXPORTED_KINDS)
  kind!: NotExportedKind;
}

export class ManualBookingMarkDto {
  @ApiProperty({ type: String, nullable: true })
  markedByName!: string | null;

  @ApiProperty()
  markedAt!: string;
}

export class NotExportedRowDto {
  @ApiProperty({ example: '2026-01' })
  month!: string;

  @ApiProperty({ enum: NOT_EXPORTED_KINDS })
  kind!: NotExportedKind;

  @ApiProperty()
  count!: number;

  @ApiProperty({ type: String, nullable: true })
  total!: string | null;

  @ApiProperty()
  withoutCostCount!: number;

  @ApiProperty({ type: ManualBookingMarkDto, nullable: true })
  mark!: ManualBookingMarkDto | null;
}

export class NotExportedItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: '2026-01-15' })
  date!: string;

  @ApiProperty()
  reference!: string;

  @ApiProperty({ type: String, nullable: true })
  party!: string | null;

  @ApiProperty({ type: String, nullable: true })
  quantity!: string | null;

  @ApiProperty({ type: String, nullable: true })
  amount!: string | null;

  @ApiProperty({ type: String, nullable: true })
  discount!: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  reason?: string | null;

  @ApiProperty({
    type: String,
    enum: ['SUPPLIER_BONUS'],
    nullable: true,
    required: false,
  })
  reasonCode?: 'SUPPLIER_BONUS' | null;

  @ApiProperty()
  href!: string;
}

export class NotExportedListItemDto extends NotExportedItemDto {
  @ApiProperty({ enum: NOT_EXPORTED_KINDS })
  kind!: NotExportedKind;
}

export class NotExportedControlSumDto {
  @ApiProperty({ example: '2026-01' })
  month!: string;

  @ApiProperty({ description: 'IBAN of the own bank account.' })
  iban!: string;

  @ApiProperty({ description: 'Money received according to the bank.' })
  received!: string;

  @ApiProperty()
  exported!: string;

  @ApiProperty()
  notExported!: string;

  @ApiProperty({ description: 'received - exported - notExported' })
  difference!: string;
}
