import { ApiProperty } from '@nestjs/swagger';

export class PickerlWarningDto {
  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;
}

export class PickerlNextSuggestionDto {
  @ApiProperty({ example: '2026-12-06', description: 'Inspection date (UTC)' })
  inspected_on!: string;

  @ApiProperty({ example: 2027 })
  year!: number;

  @ApiProperty({ example: 8 })
  month!: number;

  @ApiProperty({
    enum: [
      'TOLERANCE_MONTH_KEPT',
      'ANNUAL_BY_VEHICLE_AGE',
      'ANNUAL_VEHICLE',
      'CAPPED_AT_TENTH_YEAR',
      'INTERVAL_FROM_INSPECTION',
    ],
    enumName: 'PickerlSuggestionReason',
  })
  reason!:
    | 'TOLERANCE_MONTH_KEPT'
    | 'ANNUAL_BY_VEHICLE_AGE'
    | 'ANNUAL_VEHICLE'
    | 'CAPPED_AT_TENTH_YEAR'
    | 'INTERVAL_FROM_INSPECTION';

  @ApiProperty({ example: 1 })
  interval_years!: number;

  @ApiProperty({ type: Number, nullable: true, example: 5 })
  annual_from_age_years!: number | null;
}

export class PickerlDueDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Next due month as YYYY-MM',
    example: '2027-03',
  })
  due_month!: string | null;

  @ApiProperty({
    enum: ['OK', 'DUE_SOON', 'IN_GRACE', 'OVERDUE', 'UNKNOWN'],
    enumName: 'PickerlDueStatus',
  })
  status!: 'OK' | 'DUE_SOON' | 'IN_GRACE' | 'OVERDUE' | 'UNKNOWN';

  @ApiProperty({
    type: String,
    nullable: true,
    required: false,
    description:
      'Last day the sticker is still tolerated (YYYY-MM-DD, 2027 cap included); null while UNKNOWN',
    example: '2026-12-31',
  })
  latest_valid_until?: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    required: false,
    description:
      'Days left until latest_valid_until; set only while DUE_SOON or IN_GRACE',
    example: 25,
  })
  days_remaining?: number | null;

  @ApiProperty()
  rule_id!: string;

  @ApiProperty({ type: [PickerlWarningDto] })
  warnings!: PickerlWarningDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Latest recorded inspection date (YYYY-MM-DD)',
    example: '2024-05-12',
  })
  last_inspected_on!: string | null;

  @ApiProperty({
    type: () => PickerlNextSuggestionDto,
    nullable: true,
    required: false,
    description:
      'Suggested plaque month for an inspection today (rule set, vehicle age, tolerance)',
  })
  next_suggestion?: PickerlNextSuggestionDto | null;
}
