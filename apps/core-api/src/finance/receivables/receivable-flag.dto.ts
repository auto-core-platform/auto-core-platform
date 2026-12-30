import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import {
  RECEIVABLE_FLAG_KINDS,
  type ReceivableFlagKind,
} from './receivables-flag.js';

export class SetReceivableFlagDto {
  @ApiProperty({
    enum: RECEIVABLE_FLAG_KINDS,
    enumName: 'ReceivableFlagKind',
  })
  @IsIn(RECEIVABLE_FLAG_KINDS)
  kind!: ReceivableFlagKind;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Last day the mark holds (YYYY-MM-DD).',
  })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  until?: string | null;

  @ApiPropertyOptional({
    description:
      'Confirms that an active dunning block for another reason is replaced.',
  })
  @IsOptional()
  @IsBoolean()
  replaceBlock?: boolean;
}
