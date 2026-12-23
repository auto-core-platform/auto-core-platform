import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { FinanceSettingsQueryDto } from './finance-settings-query.dto.js';

export const UNLOCK_REASON_MAX_LENGTH = 500;

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

export class UnlockFiscalPeriodDto {
  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description: 'New, earlier lock date; null removes the lock.',
  })
  @ValidateIf((dto: UnlockFiscalPeriodDto) => dto.new_lock_date !== null)
  @Matches(CALENDAR_DAY)
  @IsISO8601({ strict: true })
  new_lock_date!: string | null;

  @ApiProperty({ maxLength: UNLOCK_REASON_MAX_LENGTH })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(UNLOCK_REASON_MAX_LENGTH)
  reason!: string;
}

export class FiscalPeriodUnlockPreviewQueryDto extends FinanceSettingsQueryDto {
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    description: 'Planned new lock date; omitted: the lock is removed.',
  })
  @IsOptional()
  @Matches(CALENDAR_DAY)
  @IsISO8601({ strict: true })
  new_lock_date?: string;
}

export class ReopenedAccountingExportDto {
  @ApiProperty() id!: string;
  @ApiProperty({ format: 'date' }) dateFrom!: string;
  @ApiProperty({ format: 'date' }) dateTo!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class FiscalPeriodUnlockPreviewDto {
  @ApiProperty({ type: String, format: 'date', nullable: true })
  currentLockDate!: string | null;

  @ApiProperty({
    type: [ReopenedAccountingExportDto],
    description: 'Accounting exports that cover days of the reopened period.',
  })
  exports!: ReopenedAccountingExportDto[];
}

export class FiscalPeriodUnlockResultDto {
  @ApiProperty({ type: String, format: 'date', nullable: true })
  lockDate!: string | null;
}
