import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  WORKSHOP_ADVISOR_DECISION_CHANNELS,
  WORKSHOP_AMOUNT_PATTERN,
} from './record-workshop-estimate-decision.dto.js';

export const EXTRA_WORK_MODES = [
  'LIMIT_TO_APPROVED',
  'CUSTOMER_AGREED',
] as const;

const agreed = (dto: ResolveWorkshopExtraWorkDto) =>
  dto.mode === 'CUSTOMER_AGREED';

/** AUT-3871: the way the advisor chose for declined or unconfirmed extra work. */
export class ResolveWorkshopExtraWorkDto {
  @ApiProperty({ enum: EXTRA_WORK_MODES })
  @IsIn(EXTRA_WORK_MODES)
  mode!: (typeof EXTRA_WORK_MODES)[number];

  @ApiPropertyOptional({
    minLength: 2,
    maxLength: 120,
    description:
      'Who agreed. Required for CUSTOMER_AGREED, like the fields below.',
  })
  @ValidateIf(agreed)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(2, 120)
  @MaxLength(120)
  agreed_by_name?: string;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  @ValidateIf(agreed)
  @IsISO8601()
  agreed_at?: string;

  @ApiPropertyOptional({ enum: WORKSHOP_ADVISOR_DECISION_CHANNELS })
  @ValidateIf(agreed)
  @IsIn(WORKSHOP_ADVISOR_DECISION_CHANNELS)
  channel?: (typeof WORKSHOP_ADVISOR_DECISION_CHANNELS)[number];

  @ApiPropertyOptional({
    example: '611.88',
    description:
      'Gross total the customer agreed to; must equal the order now.',
  })
  @ValidateIf(agreed)
  @Matches(WORKSHOP_AMOUNT_PATTERN)
  amount_gross?: string;
}

export class WorkshopExtraWorkResolutionDto {
  @ApiProperty({ enum: EXTRA_WORK_MODES })
  mode!: (typeof EXTRA_WORK_MODES)[number];

  @ApiProperty({
    description: 'Gross total of the order after the resolution.',
  })
  total_gross!: string;
}
