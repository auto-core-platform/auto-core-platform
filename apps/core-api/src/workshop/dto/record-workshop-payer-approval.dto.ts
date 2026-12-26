import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { WORKSHOP_AMOUNT_PATTERN } from './record-workshop-estimate-decision.dto.js';

/** Multipart fields arrive as text; a field left empty is not set. */
const trimmed = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  return value.trim() === '' ? undefined : value.trim();
};

/** AUT-4588: a payer's approval from a portal or by phone, entered by hand. */
export class RecordWorkshopPayerApprovalDto {
  @ApiPropertyOptional({ maxLength: 100 })
  @Transform(trimmed)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  number?: string;

  @ApiPropertyOptional({
    example: '500.00',
    description: 'Gross amount limit of the approval.',
  })
  @Transform(trimmed)
  @IsOptional()
  @Matches(WORKSHOP_AMOUNT_PATTERN)
  limit_amount?: string;

  @ApiProperty({ format: 'date', example: '2026-12-25' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/)
  date!: string;

  @ApiProperty({ minLength: 2, maxLength: 120, description: 'Who approved.' })
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  name!: string;
}

export class WorkshopPayerApprovalResponseDto {
  @ApiProperty()
  orderId!: string;
}
