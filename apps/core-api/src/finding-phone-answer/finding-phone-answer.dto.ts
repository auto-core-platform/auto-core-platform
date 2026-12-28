import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  WORKSHOP_ADVISOR_DECISION_CHANNELS,
  WORKSHOP_AMOUNT_PATTERN,
} from '../workshop/dto/record-workshop-estimate-decision.dto.js';
import { ReplaceWorkshopTaskLineItemDto } from '../workshop/dto/replace-workshop-task-line-items.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

export class FindingPhonePreviewDto {
  @ApiPropertyOptional({
    type: [ReplaceWorkshopTaskLineItemDto],
    description:
      'The task lines including the proposed ones. Left out when the task has them already.',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReplaceWorkshopTaskLineItemDto)
  line_items?: ReplaceWorkshopTaskLineItemDto[];

  @ApiPropertyOptional({ description: 'Required with line_items.' })
  @ValidateIf((dto: FindingPhonePreviewDto) => dto.line_items !== undefined)
  @IsInt()
  @Min(0)
  @Max(2147483647)
  line_items_version?: number;
}

export class ApproveFindingByPhoneDto extends FindingPhonePreviewDto {
  @ApiProperty({
    example: '420.00',
    description: 'The new gross total the dialog showed.',
  })
  @Matches(WORKSHOP_AMOUNT_PATTERN)
  expected_total_gross!: string;

  @ApiProperty({ example: '420.00', description: 'The gross amount agreed.' })
  @Matches(WORKSHOP_AMOUNT_PATTERN)
  amount_gross!: string;

  @ApiProperty({ minLength: 2, maxLength: 120 })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  customer_name!: string;

  @ApiProperty({ enum: WORKSHOP_ADVISOR_DECISION_CHANNELS })
  @IsIn(WORKSHOP_ADVISOR_DECISION_CHANNELS)
  channel!: (typeof WORKSHOP_ADVISOR_DECISION_CHANNELS)[number];

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  decided_at?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  approval_number?: string;

  @ApiPropertyOptional({
    description: 'Let the waiting task of the finding go on.',
  })
  @IsOptional()
  @IsBoolean()
  resume_task?: boolean;
}

export class FindingPhonePreviewResponseDto {
  @ApiProperty()
  current_total_gross!: string;

  @ApiProperty()
  extra_gross!: string;

  @ApiProperty()
  new_total_gross!: string;

  @ApiProperty({ description: 'Who approves for the order (AUT-4588).' })
  approver_name!: string;

  @ApiProperty({ type: String, nullable: true })
  approver_phone!: string | null;

  @ApiProperty({ description: 'The payer approves and needs a number.' })
  approval_number_required!: boolean;

  @ApiProperty({ type: String, nullable: true })
  approval_number!: string | null;

  @ApiProperty()
  task_waiting!: boolean;
}

export class FindingPhoneApprovalResponseDto {
  @ApiProperty()
  version_id!: string;

  @ApiProperty()
  total_gross!: string;
}
