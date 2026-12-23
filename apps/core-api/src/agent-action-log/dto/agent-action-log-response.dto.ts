import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AgentActionLogActorType } from '@prisma/client';
import {
  AGENT_ACTION_STATUSES,
  AGENT_ACTION_TIERS,
} from '../agent-action-log.types.js';
import { AuditLogResponseDto } from '../../audit/dto/audit-log-response.dto.js';

export class AgentActionSubjectRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ description: 'Order number, customer name or vehicle' })
  label!: string;
}

export class AgentActionSubjectDto {
  @ApiPropertyOptional({ type: AgentActionSubjectRefDto, nullable: true })
  order?: AgentActionSubjectRefDto | null;

  @ApiPropertyOptional({ type: AgentActionSubjectRefDto, nullable: true })
  customer?: AgentActionSubjectRefDto | null;

  @ApiPropertyOptional({ type: AgentActionSubjectRefDto, nullable: true })
  vehicle?: AgentActionSubjectRefDto | null;
}

export class AgentActionLogResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  tenantId!: string;

  @ApiProperty({ format: 'uuid' })
  traceId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  parentTraceId?: string | null;

  @ApiProperty({ enum: AgentActionLogActorType })
  actorType!: AgentActionLogActorType;

  @ApiPropertyOptional({ nullable: true })
  agentId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  onBehalfOfUserId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Name of the on-behalf-of user (first and last name). Null when the user is not a member of the tenant or has no name set.',
  })
  onBehalfOfUserName?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Email of the on-behalf-of user. Null when the user is not a member of the tenant.',
  })
  onBehalfOfUserEmail?: string | null;

  /** TenantApiKey id for public API requests (actorType API_KEY). Never the secret. */
  @ApiPropertyOptional({ nullable: true })
  apiKeyId?: string | null;

  @ApiProperty()
  actionType!: string;

  @ApiProperty({ enum: AGENT_ACTION_TIERS })
  tier!: string;

  @ApiProperty({ enum: AGENT_ACTION_STATUSES })
  status!: string;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  inputSummary?: unknown;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  resultSummary?: unknown;

  @ApiPropertyOptional({ nullable: true })
  entityType?: string | null;

  @ApiPropertyOptional({ nullable: true })
  entityId?: string | null;

  @ApiProperty()
  reversible!: boolean;

  @ApiPropertyOptional({ nullable: true })
  revertedByLogId?: string | null;

  @ApiPropertyOptional({
    type: AgentActionSubjectDto,
    nullable: true,
    description: 'Order, customer or vehicle of the row (list endpoint only)',
  })
  subject?: AgentActionSubjectDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class AgentActionLogListResponseDto {
  @ApiProperty({ type: [AgentActionLogResponseDto] })
  data!: AgentActionLogResponseDto[];

  @ApiPropertyOptional({
    type: String,
    description: 'Cursor for the next page when more results exist',
    nullable: true,
  })
  nextCursor?: string | null;
}

export class AgentActionTraceDetailResponseDto {
  @ApiProperty({ type: [AgentActionLogResponseDto] })
  logs!: AgentActionLogResponseDto[];

  @ApiProperty({ type: [AuditLogResponseDto] })
  auditEntries!: AuditLogResponseDto[];

  @ApiProperty({ description: 'True when more log rows exist than returned.' })
  logsTruncated!: boolean;

  @ApiProperty({
    description: 'True when more audit rows exist than returned.',
  })
  auditEntriesTruncated!: boolean;
}
