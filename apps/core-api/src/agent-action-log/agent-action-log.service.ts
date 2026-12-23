import { withoutErasedCustomerData } from '../audit/audit-erased-customers.js';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  type AgentActionLog,
  type AuditLog,
  type Prisma,
} from '@prisma/client';
import {
  actorLabel,
  resolveAuditActors,
} from '../audit/audit-actor.resolver.js';
import { AuditQueryBuilder } from '../audit/audit-query.builder.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { loadTenantUserContacts } from '../common/services/tenant-user-contact.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { runWithAgentAuditTrace } from './agent-action-log-audit.context.js';
import {
  buildAgentActionWhere,
  encodeAgentActionCursor,
} from './agent-action-log-query.builder.js';
import { mapAgentActionLog } from './agent-action-log.mapper.js';
import {
  agentActionRecordInputSchema,
  type AgentActionRecordInput,
} from './agent-action-log.types.js';
import {
  buildAgentActionLogCreateData,
  describeWorkError,
  resolveWorkRecordFields,
  type WorkOutcome,
} from './agent-action-log.record.js';
import { setActiveSpanAttributes } from '../common/observability/trace.js';
import { isTraceIdUuid } from '../common/services/trace-id.util.js';
import type {
  AgentActionLogListResponseDto,
  AgentActionLogResponseDto,
  AgentActionTraceDetailResponseDto,
} from './dto/index.js';
import type { QueryAgentActionsDto } from './dto/query-agent-actions.dto.js';

export const AGENT_TRACE_DETAIL_MAX_LOGS = 500;
export const AGENT_TRACE_DETAIL_MAX_AUDIT_ENTRIES = 500;

export type AgentActionRecordResult<T> = {
  id: string;
  traceId: string;
  workResult?: T;
};

@Injectable()
export class AgentActionLogService {
  private readonly logger = new Logger(AgentActionLogService.name);
  private readonly prisma: PrismaService;
  private readonly tenantContext: TenantContextService;
  private readonly requestContext: RequestContextService;

  // Fields are assigned in the body rather than declared as parameter properties: cohesion analysis
  // otherwise counts the constructor as a separate component and flags the whole class as low-cohesion.
  constructor(
    prisma: PrismaService,
    tenantContext: TenantContextService,
    requestContext: RequestContextService,
  ) {
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.requestContext = requestContext;
  }

  async record<T>(
    input: AgentActionRecordInput,
    work?: () => Promise<T>,
    metadataFromResult?: (
      result: T | undefined,
    ) => Partial<AgentActionRecordInput>,
  ): Promise<AgentActionRecordResult<T>> {
    const parsed = agentActionRecordInputSchema.parse(input);
    const tenantId = await this.tenantContext.getTenantId();
    const traceId = parsed.traceId ?? this.requireTraceId();
    setActiveSpanAttributes({ 'agent.trace_id': traceId });

    const outcome = await this.runWork(traceId, work);
    let logId: string | undefined;
    try {
      const created = await this.prisma.agentActionLog.create({
        data: buildAgentActionLogCreateData(
          parsed,
          { tenantId, traceId },
          resolveWorkRecordFields(parsed, outcome, metadataFromResult),
        ),
      });
      logId = created.id;
    } catch (logError) {
      if (!outcome.failed) {
        // Fail closed: an agent action without a log row never gets a success response.
        throw logError;
      }
      // The work error is the cause the caller needs; log only the name and trace id of the follow-up.
      this.logger.error(
        `Agent action log write failed after failed work (${logError instanceof Error ? logError.name : typeof logError}, traceId ${traceId})`,
      );
    }

    if (outcome.failed || logId === undefined) {
      throw outcome.error instanceof Error
        ? outcome.error
        : new Error(describeWorkError(outcome.error));
    }
    return { id: logId, traceId, workResult: outcome.result };
  }

  async recordInTransaction<T = never>(
    input: AgentActionRecordInput,
    transaction: Prisma.TransactionClient,
    work?: () => Promise<T>,
    metadataFromResult?: (
      result: T | undefined,
    ) => Partial<AgentActionRecordInput>,
  ): Promise<AgentActionRecordResult<T>> {
    const parsed = agentActionRecordInputSchema.parse(input);
    const tenantId = await this.tenantContext.getTenantId();
    const traceId = parsed.traceId ?? this.requireTraceId();
    setActiveSpanAttributes({ 'agent.trace_id': traceId });
    const workResult = work
      ? await runWithAgentAuditTrace(traceId, work)
      : undefined;

    const created = await transaction.agentActionLog.create({
      data: buildAgentActionLogCreateData(
        parsed,
        { tenantId, traceId },
        resolveWorkRecordFields(
          parsed,
          {
            failed: false,
            error: undefined,
            result: workResult,
          },
          metadataFromResult,
        ),
      ),
    });

    return { id: created.id, traceId, workResult };
  }

  async findAll(
    query: QueryAgentActionsDto,
  ): Promise<AgentActionLogListResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const limit = query.limit ?? 20;
    const where = buildAgentActionWhere(tenantId, query);

    const records = await this.prisma.agentActionLog.findMany({
      where,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    const hasMore = records.length > limit;
    const page = hasMore ? records.slice(0, limit) : records;
    const last = page.at(-1);

    return {
      data: await this.mapWithOnBehalfOfContacts(tenantId, page),
      nextCursor:
        hasMore && last
          ? encodeAgentActionCursor({
              createdAt: last.created_at.toISOString(),
              id: last.id,
            })
          : null,
    };
  }

  async findByTraceId(
    traceId: string,
  ): Promise<AgentActionTraceDetailResponseDto> {
    if (!isTraceIdUuid(traceId)) {
      throw new BadRequestException('traceId must be a UUID');
    }

    // audit_logs.request_id is a text column holding the lowercase trace id.
    const normalizedTraceId = traceId.toLowerCase();
    const tenantId = await this.tenantContext.getTenantId();
    const fetchedLogs = await this.prisma.agentActionLog.findMany({
      where: { tenant_id: tenantId, trace_id: normalizedTraceId },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      take: AGENT_TRACE_DETAIL_MAX_LOGS + 1,
    });

    if (fetchedLogs.length === 0) {
      throw new NotFoundException(
        `No agent action log entries found for trace ${normalizedTraceId}`,
      );
    }

    const fetchedAuditRecords = await this.prisma.auditLog.findMany({
      where: { tenant_id: tenantId, request_id: normalizedTraceId },
      orderBy: { occurred_at: 'asc' },
      take: AGENT_TRACE_DETAIL_MAX_AUDIT_ENTRIES + 1,
    });

    const logs = fetchedLogs.slice(0, AGENT_TRACE_DETAIL_MAX_LOGS);
    const auditRecords = await withoutErasedCustomerData(
      this.prisma,
      tenantId,
      fetchedAuditRecords.slice(0, AGENT_TRACE_DETAIL_MAX_AUDIT_ENTRIES),
    );

    return {
      logs: await this.mapWithOnBehalfOfContacts(tenantId, logs),
      auditEntries: await this.mapWithActorNames(tenantId, auditRecords),
      logsTruncated: fetchedLogs.length > AGENT_TRACE_DETAIL_MAX_LOGS,
      auditEntriesTruncated:
        fetchedAuditRecords.length > AGENT_TRACE_DETAIL_MAX_AUDIT_ENTRIES,
    };
  }

  /** Runs the work inside the audit trace. Any rejection is a failure, even a falsy thrown value. */
  private async runWork<T>(
    traceId: string,
    work?: () => Promise<T>,
  ): Promise<WorkOutcome<T>> {
    if (!work) {
      return { failed: false, error: undefined, result: undefined };
    }
    try {
      return {
        failed: false,
        error: undefined,
        result: await runWithAgentAuditTrace(traceId, work),
      };
    } catch (error) {
      return { failed: true, error, result: undefined };
    }
  }

  /** One contact lookup per page, so rows never query users one by one. */
  private async mapWithOnBehalfOfContacts(
    tenantId: string,
    records: AgentActionLog[],
  ): Promise<AgentActionLogResponseDto[]> {
    const contacts = await loadTenantUserContacts(
      this.prisma,
      tenantId,
      records.map((record) => record.on_behalf_of_user_id),
    );
    return records.map((record) =>
      mapAgentActionLog(
        record,
        record.on_behalf_of_user_id
          ? contacts.get(record.on_behalf_of_user_id)
          : undefined,
      ),
    );
  }

  /** Audit rows store only the actor id; one member lookup per trace names them all. */
  private async mapWithActorNames(tenantId: string, records: AuditLog[]) {
    const actors = await resolveAuditActors(
      this.prisma,
      tenantId,
      records.map((record) => record.actor_user_id),
    );
    return records.map((record) =>
      AuditQueryBuilder.mapRecordToDto(
        record,
        actorLabel(actors.get(record.actor_user_id ?? '')),
      ),
    );
  }

  private requireTraceId(): string {
    const traceId = this.requestContext.getTraceId();
    if (!traceId) {
      throw new BadRequestException(
        'traceId is required when no request trace context is available',
      );
    }
    return traceId;
  }
}
