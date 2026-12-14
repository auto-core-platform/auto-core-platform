import { Injectable } from '@nestjs/common';
import { AuditActorType, AuditLogAction, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import {
  QueryAuditLogsDto,
  AuditLogListResponseDto,
  AuditEntityTypeListResponseDto,
  AuditIntegrityResponseDto,
} from './dto/index.js';
import { canonicalAuditEntityTypes } from './audit-entity-type.util.js';
import { AuditQueryBuilder } from './audit-query.builder.js';

export type RecordTenantAuditParams = {
  entityType: string;
  entityId: string;
  action: AuditLogAction;
  /**
   * Defaults to the authenticated user's ID (as the Prisma audit extension does) when omitted for a USER write.
   * An explicit value, including null, is kept; SYSTEM and MIGRATION writes default to null.
   */
  actorUserId?: string | null;
  /** USER unless the write is made by the system, such as a public estimate decision. */
  actorType?: AuditActorType;
  source?: string | null;
  before?: unknown;
  after?: unknown;
  diff?: unknown;
};

/** Minimum retention shown to users; nothing in the app purges audit entries (ADR-0048). */
export const AUDIT_RETENTION_YEARS = 7;

@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async findAll(query: QueryAuditLogsDto): Promise<AuditLogListResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const pagination = AuditQueryBuilder.resolvePagination(
      query.page,
      query.limit,
    );
    const where = AuditQueryBuilder.buildWhere(tenantId, query);
    const orderBy = AuditQueryBuilder.buildOrderBy(query);

    const [records, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        skip: pagination.skip,
        take: pagination.take,
        orderBy,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    const deleted = await this.findDeletedEntityKeys(tenantId, records);
    return AuditQueryBuilder.buildPaginatedResponse(
      records,
      total,
      pagination,
      deleted,
    );
  }

  /** Entities of this page that have a DELETE entry anywhere in the log (one batched query, no N+1). */
  private async findDeletedEntityKeys(
    tenantId: string,
    records: { entity_type: string; entity_id: string }[],
  ): Promise<Set<string>> {
    if (records.length === 0) return new Set();
    const pairs = new Map(
      records.map((record) => [
        AuditQueryBuilder.entityKey(record.entity_type, record.entity_id),
        { entity_type: record.entity_type, entity_id: record.entity_id },
      ]),
    );
    const deleted = await this.prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        action: AuditLogAction.DELETE,
        OR: [...pairs.values()],
      },
      select: { entity_type: true, entity_id: true },
      distinct: ['entity_type', 'entity_id'],
    });
    return new Set(
      deleted.map((row) =>
        AuditQueryBuilder.entityKey(row.entity_type, row.entity_id),
      ),
    );
  }

  async findEntityTypes(): Promise<AuditEntityTypeListResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.auditLog.findMany({
      where: { tenant_id: tenantId },
      distinct: ['entity_type'],
      select: { entity_type: true },
      orderBy: { entity_type: 'asc' },
    });
    return {
      data: canonicalAuditEntityTypes(rows.map((row) => row.entity_type)),
    };
  }

  /**
   * Re-verifies the tenant's hash chain and returns the result. The database trigger on audit_integrity_checks
   * runs audit_logs_verify_chain on every write, so the chain hash is defined in one place only (SQL).
   */
  async verifyIntegrity(): Promise<AuditIntegrityResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const check = await this.prisma.auditIntegrityCheck.upsert({
      where: { tenant_id: tenantId },
      create: { tenant_id: tenantId },
      update: { checked_at: new Date() },
    });
    return {
      status: check.status === 'OK' ? 'OK' : 'BROKEN',
      checkedEntries: Number(check.checked_entries),
      checkedAt: check.checked_at.toISOString(),
      firstBrokenIndex:
        check.first_broken_index === null
          ? null
          : Number(check.first_broken_index),
      retentionYears: AUDIT_RETENTION_YEARS,
    };
  }

  async recordTenantMutation(
    params: RecordTenantAuditParams,
    client: Pick<PrismaService, 'auditLog'> = this.prisma,
  ): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const authUser = this.tenantContext.getAuthenticatedUser();
    const requestMeta = TenantContextStorage.getRequestMeta();
    const actorType = params.actorType ?? AuditActorType.USER;

    await client.auditLog.create({
      data: {
        tenant_id: tenantId,
        entity_type: params.entityType,
        entity_id: params.entityId,
        action: params.action,
        actor_user_id: resolveActorUserId(params, actorType, authUser?.userId),
        actor_email: authUser?.email ?? null,
        actor_role: authUser?.role ?? null,
        actor_type: actorType,
        ...requestFields(requestMeta, params.source),
        before: jsonOrNull(params.before),
        after: jsonOrNull(params.after),
        diff: jsonOrNull(params.diff),
      },
    });
  }
}

/** An explicit value (even null) wins; otherwise the authenticated user for USER writes, else null. */
function resolveActorUserId(
  params: RecordTenantAuditParams,
  actorType: AuditActorType,
  authUserId: string | undefined,
): string | null {
  if (params.actorUserId !== undefined) return params.actorUserId;
  return actorType === AuditActorType.USER ? (authUserId ?? null) : null;
}

/** Request-derived columns; an explicit caller source wins over the request's. */
function requestFields(
  requestMeta: ReturnType<typeof TenantContextStorage.getRequestMeta>,
  source: string | null | undefined,
) {
  return {
    request_id: correlationId(requestMeta),
    ip_address: requestMeta?.ip ?? null,
    user_agent: requestMeta?.userAgent ?? null,
    source: source ?? requestMeta?.source ?? null,
  };
}

/** A JSON column value, or Prisma's JsonNull when the value is absent. */
function jsonOrNull(
  value: unknown,
): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value ? value : Prisma.JsonNull;
}

/**
 * Same correlation rule as the Prisma audit extension: the agent trace when inside an agent action, otherwise the
 * request ID.
 */
function correlationId(
  requestMeta: ReturnType<typeof TenantContextStorage.getRequestMeta>,
): string | null {
  return requestMeta?.auditCorrelationId ?? requestMeta?.requestId ?? null;
}
