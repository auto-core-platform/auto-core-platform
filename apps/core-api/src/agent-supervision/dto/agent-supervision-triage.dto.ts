import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export type SupervisionTriageKind =
  | 'PENDING_APPROVAL'
  | 'CUSTOMER_WAITING'
  | 'CUSTOMER_DECISION'
  | 'OVERDUE_LOANER';

export type SupervisionTriageAllowedAction = 'APPROVE_REJECT' | 'OPEN_RECORD';

export class QueryAgentSupervisionTriageDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Opaque cursor from a previous triage list response.',
  })
  @IsOptional()
  @IsString()
  cursor?: string;
}

/** Hint kinds that can be marked as seen; proposals are decided instead. */
export const SEEN_TRIAGE_KINDS = [
  'CUSTOMER_WAITING',
  'CUSTOMER_DECISION',
  'OVERDUE_LOANER',
] as const;

export class MarkSupervisionTriageSeenDto {
  @ApiProperty({ enum: SEEN_TRIAGE_KINDS })
  @IsIn(SEEN_TRIAGE_KINDS)
  kind!: (typeof SEEN_TRIAGE_KINDS)[number];

  @ApiProperty({ maxLength: 64 })
  @IsString()
  @MaxLength(64)
  entity_id!: string;
}

export class AgentSupervisionTriageSubjectDto {
  @ApiProperty({ type: String, nullable: true })
  customer_name!: string | null;

  @ApiProperty({ type: String, nullable: true })
  customer_phone!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "Plate of the customer's vehicle on the order.",
  })
  vehicle_plate!: string | null;

  @ApiProperty({ type: String, nullable: true })
  order_number!: string | null;

  @ApiProperty({ type: String, nullable: true })
  loaner_name!: string | null;

  @ApiProperty({ type: String, nullable: true })
  loaner_plate!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Name of the owning site when it is not the active one; its record opens only after switching.',
  })
  other_site_name!: string | null;
}

export class AgentSupervisionTriageItemDto {
  @ApiProperty({
    enum: [
      'PENDING_APPROVAL',
      'CUSTOMER_WAITING',
      'CUSTOMER_DECISION',
      'OVERDUE_LOANER',
    ],
  })
  kind!: SupervisionTriageKind;

  @ApiProperty()
  entity_id!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Authorized site that owns this inbox item; null for tenant-wide proposals without a site.',
  })
  site_id!: string | null;

  @ApiProperty({
    description: 'Stable machine reason code for ordering and display.',
  })
  reason!: string;

  @ApiProperty()
  created_at!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  due_at!: string | null;

  @ApiProperty({
    description: 'In-app path to the underlying record.',
  })
  record_link!: string;

  @ApiProperty({ enum: ['APPROVE_REJECT', 'OPEN_RECORD'] })
  allowed_action!: SupervisionTriageAllowedAction;

  @ApiProperty({
    type: AgentSupervisionTriageSubjectDto,
    nullable: true,
    description: 'Who and what the hint is about; null for agent proposals.',
  })
  subject!: AgentSupervisionTriageSubjectDto | null;
}

export class AgentSupervisionTriageListResponseDto {
  @ApiProperty({ type: [AgentSupervisionTriageItemDto] })
  data!: AgentSupervisionTriageItemDto[];

  @ApiPropertyOptional({ type: String, nullable: true })
  next_cursor!: string | null;
}

export class AgentSupervisionTriageSummaryResponseDto {
  @ApiProperty({ description: 'Open inbox entries of the active site.' })
  count!: number;

  @ApiProperty({
    description:
      'Pending proposals among them that expire today (Europe/Vienna).',
  })
  expires_today_count!: number;
}
