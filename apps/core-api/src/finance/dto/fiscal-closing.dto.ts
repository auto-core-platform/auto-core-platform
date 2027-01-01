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
import { UNLOCK_REASON_MAX_LENGTH } from './fiscal-period-unlock.dto.js';

export class SetClosingDateDto {
  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description:
      'Last day of the month in closing: before today and after the lock date. Null opens the month for everyone.',
  })
  @ValidateIf((dto: SetClosingDateDto) => dto.closing_date !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  closing_date!: string | null;

  @ApiPropertyOptional({
    maxLength: UNLOCK_REASON_MAX_LENGTH,
    description: 'Required when the date moves back or is removed.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(UNLOCK_REASON_MAX_LENGTH)
  reason?: string;
}

export class ClosingDateResponseDto {
  @ApiProperty() legal_entity_id!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  closing_date!: string | null;
}
