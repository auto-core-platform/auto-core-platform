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

/** AUT-4400: who carries an issued extra part instead of the customer. */
export const EXTRA_WORK_ISSUED_BEARERS = ['GOODWILL', 'INTERNAL'] as const;

const movesIssued = (dto: ResolveWorkshopExtraWorkDto) =>
  dto.issued_lines_bearer !== undefined;

const agreed = (dto: ResolveWorkshopExtraWorkDto) =>
  dto.mode === 'CUSTOMER_AGREED';

/** AUT-3871: the way the advisor chose for declined or unconfirmed extra work. */
export class ResolveWorkshopExtraWorkDto {
  @ApiProperty({ enum: EXTRA_WORK_MODES })
  @IsIn(EXTRA_WORK_MODES)
  mode!: (typeof EXTRA_WORK_MODES)[number];

  @ApiPropertyOptional({
    enum: EXTRA_WORK_ISSUED_BEARERS,
    description:
      'LIMIT_TO_APPROVED only: moves issued extra parts to this cost bearer instead of removing them.',
  })
  @ValidateIf(movesIssued)
  @IsIn(EXTRA_WORK_ISSUED_BEARERS)
  issued_lines_bearer?: (typeof EXTRA_WORK_ISSUED_BEARERS)[number];

  @ApiPropertyOptional({
    minLength: 2,
    maxLength: 500,
    description: 'Required with issued_lines_bearer.',
  })
  @ValidateIf(movesIssued)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(2, 500)
  @MaxLength(500)
  reason?: string;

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

export class WorkshopExtraWorkIssuedLineDto {
  @ApiProperty()
  line_id!: string;

  @ApiProperty()
  task_id!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({
    description:
      'True for an extra part, which can move to another cost bearer. False for an approved line that grew, whose issue must be undone, and for a billed line.',
  })
  movable!: boolean;
}

/** AUT-4400: issued parts that stand in the way of limiting the order. */
export class WorkshopExtraWorkIssuedDto {
  @ApiProperty({
    description:
      'Goodwill and internal can only be chosen with split invoicing.',
  })
  split_invoicing_enabled!: boolean;

  @ApiProperty({
    description:
      'Goodwill is invoiced to a payer: false when none is set for the vehicle brand.',
  })
  goodwill_payer_configured!: boolean;

  @ApiProperty({ type: [WorkshopExtraWorkIssuedLineDto] })
  issued_lines!: WorkshopExtraWorkIssuedLineDto[];
}
