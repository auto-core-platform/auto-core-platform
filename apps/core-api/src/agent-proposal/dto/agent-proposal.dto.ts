import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsArray,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  ArrayMaxSize,
  ArrayMinSize,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AgentPolicyTier, AgentProposalStatus } from '@prisma/client';

export class QueryAgentProposalsDto {
  @ApiPropertyOptional({
    enum: AgentProposalStatus,
    description:
      'Filter by proposal status (APPROVED also returns EXECUTED proposals)',
  })
  @IsOptional()
  @IsEnum(AgentProposalStatus)
  status?: AgentProposalStatus;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 100,
    default: 50,
    description: 'Maximum number of items to return',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    description: 'next_cursor of the previous page; returns older proposals',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'When set, return only proposals with these IDs (still tenant-scoped)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }
    if (Array.isArray(value)) {
      return value as string[];
    }
    return [value] as string[];
  })
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  ids?: string[];

  @ApiPropertyOptional({
    maxLength: 100,
    description:
      'Search order number, customer, plate, proposal text and rejection reason',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Only proposals created at or after this instant',
  })
  @IsOptional()
  @IsISO8601()
  created_from?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Only proposals created before this instant',
  })
  @IsOptional()
  @IsISO8601()
  created_to?: string;
}

export class RejectAgentProposalDto {
  @ApiPropertyOptional({
    description: 'Reason for rejecting the proposal',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class BatchApplyAgentProposalsDto {
  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  ids!: string[];
}

export class BatchApplyAgentProposalResultDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['applied', 'failed'] })
  status!: 'applied' | 'failed';

  @ApiPropertyOptional({ type: String })
  error?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Stable code of the failure when it is a known one.',
  })
  error_code?: string;

  @ApiPropertyOptional({ type: Object })
  proposal?: object;
}

export class BatchApplyAgentProposalsResponseDto {
  @ApiProperty({ type: [BatchApplyAgentProposalResultDto] })
  results!: BatchApplyAgentProposalResultDto[];
}

export class CreateAgentProposalDto {
  @ApiProperty({ example: 'workshop_order.add_line' })
  @IsString()
  @IsNotEmpty()
  action_type!: string;

  @ApiProperty({ type: 'object', additionalProperties: true })
  @IsObject()
  payload_json!: Record<string, unknown>;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  preview_json?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Optional correlation trace ID (UUID)' })
  @IsOptional()
  @IsUUID()
  trace_id?: string;

  @ApiPropertyOptional({
    enum: AgentPolicyTier,
    default: AgentPolicyTier.PROPOSE,
  })
  @IsOptional()
  @IsEnum(AgentPolicyTier)
  tier?: AgentPolicyTier;
}

export class SubmitPendingAgentActionDto {
  @ApiProperty({ example: 'workshop_order.add_line' })
  @IsString()
  @IsNotEmpty()
  action_type!: string;

  @ApiProperty({ type: 'object', additionalProperties: true })
  @IsObject()
  payload_json!: Record<string, unknown>;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Optional correlation UUID stored in preview_json.mcp_command_idempotency for orchestration with MCP; does not claim an MCP write receipt (REST-wide idempotency is out of scope).',
  })
  @IsOptional()
  @IsUUID()
  command_id?: string;
}

export class AgentProposalEffectiveSummaryDto {
  @ApiProperty({ type: String, nullable: true })
  target_type!: string | null;

  @ApiProperty({ type: String, nullable: true })
  target_id!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  amount_eur!: number | null;
}

export class AgentProposalEstimateImpactDto {
  @ApiProperty({
    enum: ['SENT', 'APPROVED'],
    description:
      'SENT: the customer has not answered yet. APPROVED: the customer confirmed this estimate.',
  })
  status!: 'SENT' | 'APPROVED';

  @ApiProperty({
    type: String,
    example: '502.08',
    description: 'Gross total of the estimate the customer has.',
  })
  estimate_gross!: string;

  @ApiProperty({
    type: String,
    example: '723.24',
    description:
      'Gross total once the open line proposals of this order in the response are approved (HUMAN_ONLY left out).',
  })
  new_gross!: string;

  @ApiProperty({
    description:
      'True when the new total exceeds an approved estimate by the overrun threshold.',
  })
  over_threshold!: boolean;
}

export class AgentProposalWorkshopOrderSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, nullable: true, example: 'WO-2026-0001' })
  order_number!: string | null;

  @ApiProperty({ type: String, nullable: true })
  customer_name!: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  customer_id!: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  vehicle_id!: string | null;

  @ApiProperty({ type: String, nullable: true })
  vehicle_registration!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2019 Volkswagen Golf',
  })
  vehicle_description!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Name of the site that owns the order.',
  })
  site_name!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Id of the site that owns the order.',
  })
  site_id!: string | null;

  @ApiProperty({
    description:
      'False when the order belongs to another site than the active one. Such a proposal can only be approved after switching to that site.',
  })
  in_active_site!: boolean;

  @ApiProperty({
    description:
      'True when the order can no longer be changed (invoiced, cancelled, completed stock prep). Such a proposal can only be rejected.',
  })
  is_locked!: boolean;

  @ApiPropertyOptional({
    type: AgentProposalEstimateImpactDto,
    nullable: true,
    description:
      'Set on list and detail reads with open line proposals when the customer has a sent or approved estimate.',
  })
  estimate_impact?: AgentProposalEstimateImpactDto | null;
}

export class AgentProposalSubjectRefDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Readable name: customer name, plate, number.' })
  label!: string;
}

export class AgentProposalSubjectContextDto {
  @ApiProperty({ type: AgentProposalSubjectRefDto, nullable: true })
  customer!: AgentProposalSubjectRefDto | null;

  @ApiProperty({
    type: AgentProposalSubjectRefDto,
    nullable: true,
    description: 'Holder (owner customer) a vehicle proposal assigns.',
  })
  holder!: AgentProposalSubjectRefDto | null;

  @ApiProperty({ type: AgentProposalSubjectRefDto, nullable: true })
  vehicle!: AgentProposalSubjectRefDto | null;

  @ApiProperty({ type: AgentProposalSubjectRefDto, nullable: true })
  order!: AgentProposalSubjectRefDto | null;

  @ApiProperty({ type: AgentProposalSubjectRefDto, nullable: true })
  invoice!: AgentProposalSubjectRefDto | null;

  @ApiProperty({ type: String, nullable: true })
  bay_name!: string | null;

  @ApiProperty({
    type: Object,
    additionalProperties: { type: 'string', nullable: true },
    nullable: true,
    description:
      'Current customer values of the fields a customer.update proposal changes, keyed by field name.',
  })
  customer_current!: Record<string, string | null> | null;
}

export class AgentProposalSuccessorDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: AgentProposalStatus })
  status!: AgentProposalStatus;

  @ApiProperty()
  created_at!: string;
}

export class AgentProposalResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  tenant_id!: string;

  @ApiProperty()
  trace_id!: string;

  @ApiProperty()
  action_type!: string;

  @ApiProperty({ enum: AgentPolicyTier })
  tier!: AgentPolicyTier;

  @ApiProperty({ enum: AgentProposalStatus })
  status!: AgentProposalStatus;

  @ApiPropertyOptional({
    type: AgentProposalSuccessorDto,
    nullable: true,
    description:
      'Set on list and detail reads of an expired proposal that was submitted again: the new proposal. Such a proposal cannot be submitted a second time.',
  })
  resubmitted_as?: AgentProposalSuccessorDto | null;

  @ApiProperty({ type: 'object', additionalProperties: true })
  payload_json!: Record<string, unknown>;

  @ApiProperty({ type: AgentProposalEffectiveSummaryDto })
  effective_summary!: AgentProposalEffectiveSummaryDto;

  @ApiProperty({
    type: AgentProposalWorkshopOrderSummaryDto,
    nullable: true,
    description:
      'Readable workshop order context (order number, customer, vehicle). Filled on list and detail reads; null for other proposals, on write responses, and when the order is not visible to the caller.',
  })
  workshop_order_summary!: AgentProposalWorkshopOrderSummaryDto | null;

  @ApiPropertyOptional({
    description:
      'True on list and detail reads when the order already holds a line with the same description or item number.',
  })
  duplicates_order_line?: boolean;

  @ApiProperty({
    type: AgentProposalSubjectContextDto,
    nullable: true,
    description:
      'Readable customer, vehicle, order, invoice and bay of the proposal. Filled on list and detail reads; null when nothing resolves.',
  })
  subject_context!: AgentProposalSubjectContextDto | null;

  @ApiProperty({
    type: Object,
    additionalProperties: true,
    nullable: true,
  })
  preview_json!: Record<string, unknown> | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Set on list and detail reads when the caller may see the card but not approve it (AGENT_PROPOSAL_ACTION_NOT_PERMITTED: the target action is closed to the caller role). Null otherwise.',
  })
  approval_blocked_code!: string | null;

  @ApiProperty({ type: String, nullable: true })
  created_by_agent!: string | null;

  @ApiProperty({ type: String, nullable: true })
  decided_by!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Name of the user who decided (first and last name). Null when the proposal is undecided or the user has no name set.',
  })
  decided_by_name!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Email of the user who decided. Null when the proposal is undecided or the user is not a member of the tenant.',
  })
  decided_by_email!: string | null;

  @ApiProperty({ type: String, nullable: true })
  decided_at!: string | null;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Stable code of a known failure or conflict reason (e.g. AGENT_PROPOSAL_ORDER_INVOICED); the client localizes it.',
  })
  reason_code!: string | null;

  @ApiProperty()
  expires_at!: string;

  @ApiProperty()
  created_at!: string;

  @ApiProperty()
  updated_at!: string;
}

export class AgentProposalListResponseDto {
  @ApiProperty({ type: [AgentProposalResponseDto] })
  data!: AgentProposalResponseDto[];

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'All proposals matching the filters. Set on the first page only; null on later pages or when a site-scoped count is too large.',
  })
  total!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Cursor of the next (older) page; null on the last page',
  })
  next_cursor!: string | null;
}
