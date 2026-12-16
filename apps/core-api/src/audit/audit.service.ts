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
import { SiteContextService } from '../site/site-context.service.js';
import {
  actorLabel,
  findAuditActorIdsByName,
  resolveAuditActors,
} from './audit-actor.resolver.js';
import {
  applyAuditFieldPolicy,
  applyAuditFieldPolicyToDiff,
} from './audit-field-policy.js';
import { AuditQueryBuilder } from './audit-query.builder.js';

const SEARCH_RESOLVE_LIMIT = 50;
const NOISE_SCAN_CHUNK = 500;
const NOISE_SCAN_LIMIT = 10_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True when the after side lacks a key of the before side (select-limited result vs full row). */
function hasMissingAfterKeys(before: unknown, after: unknown): boolean {
  if (!isPlainObject(before) || !isPlainObject(after)) return false;
  return Object.keys(before).some((key) => !(key in after));
}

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
    private readonly siteContext: SiteContextService,
  ) {}

  async findAll(query: QueryAuditLogsDto): Promise<AuditLogListResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const pagination = AuditQueryBuilder.resolvePagination(
      query.page,
      query.limit,
    );
    const matchedEntityIds = await this.findEntityIdsByDisplayName(
      tenantId,
      query.search,
    );
    const matchedActorUserIds = await this.findActorUserIdsByName(
      tenantId,
      query.search,
    );
    const where = AuditQueryBuilder.buildWhere(
      tenantId,
      query,
      matchedEntityIds,
      matchedActorUserIds,
    );
    if (query.onlyRealChanges) {
      const noiseIds = await this.findNoiseRowIds(where);
      if (noiseIds.length > 0) {
        where.AND = [{ NOT: { id: { in: noiseIds } } }];
      }
    }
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
    const actorNames = await this.resolveActorNames(tenantId, records);
    return AuditQueryBuilder.buildPaginatedResponse(
      records,
      total,
      pagination,
      deleted,
      actorNames,
    );
  }

  /**
   * AUT-2647 legacy noise: UPDATE rows whose after side lacks keys of the before
   * side (select-limited result compared with the full row). Read-only lookup.
   */
  private async findNoiseRowIds(
    where: Prisma.AuditLogWhereInput,
  ): Promise<string[]> {
    const noiseIds: string[] = [];
    let cursor: string | undefined;
    for (
      let scanned = 0;
      scanned < NOISE_SCAN_LIMIT;
      scanned += NOISE_SCAN_CHUNK
    ) {
      const rows = await this.prisma.auditLog.findMany({
        where: { ...where, action: AuditLogAction.UPDATE },
        select: { id: true, before: true, after: true },
        orderBy: { id: 'asc' },
        take: NOISE_SCAN_CHUNK,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const row of rows) {
        if (hasMissingAfterKeys(row.before, row.after)) noiseIds.push(row.id);
      }
      if (rows.length < NOISE_SCAN_CHUNK) break;
      cursor = rows[rows.length - 1].id;
    }
    return noiseIds;
  }

  /** Members of this tenant whose name or email matches the term; the log stores only actor_user_id. */
  private async findActorUserIdsByName(
    tenantId: string,
    search?: string,
  ): Promise<string[]> {
    const term = search?.trim();
    if (!term) return [];
    return findAuditActorIdsByName(this.prisma, tenantId, term);
  }

  /** Actor display names for this page, read from the tenant's members at read time (one batched query). */
  private async resolveActorNames(
    tenantId: string,
    records: { actor_user_id: string | null }[],
  ): Promise<Map<string, string>> {
    const actors = await resolveAuditActors(
      this.prisma,
      tenantId,
      records.map((record) => record.actor_user_id),
    );
    const names = new Map<string, string>();
    for (const [id, actor] of actors) {
      const label = actorLabel(actor);
      if (label) names.set(id, label);
    }
    return names;
  }

  /**
   * Resolves a document number, plate or name to record ids from the live tables, so older log rows without a stored
   * label (and the draft entry of an invoice that got its number later) are found too. Tenant-scoped, capped per type
   * (a broad term stops resolving after SEARCH_RESOLVE_LIMIT records per type). Workshop orders are resolved only in the
   * caller's authorized sites (the order access rule); invoices, vehicles and customers are tenant-wide like the log.
   * A multi-word term ("Anna Huber") must have every word in the customer's company, first or last name.
   */
  private async findEntityIdsByDisplayName(
    tenantId: string,
    search?: string,
  ): Promise<string[]> {
    const term = search?.trim();
    if (!term) return [];
    const contains = { contains: term, mode: 'insensitive' as const };
    const select = { id: true };
    const take = SEARCH_RESOLVE_LIMIT;
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const [invoices, orders, vehicles, customers] = await Promise.all([
      this.prisma.invoice.findMany({
        where: {
          tenant_id: tenantId,
          OR: [{ invoice_number: contains }, { draft_number: contains }],
        },
        select,
        take,
      }),
      this.prisma.workshopOrder.findMany({
        where: {
          tenant_id: tenantId,
          site_id: { in: siteIds },
          order_number: contains,
        },
        select,
        take,
      }),
      this.prisma.vehicle.findMany({
        where: { tenant_id: tenantId, plate: contains },
        select,
        take,
      }),
      this.prisma.customer.findMany({
        where: {
          tenant_id: tenantId,
          AND: term.split(/\s+/).map((word) => {
            const wordContains = {
              contains: word,
              mode: 'insensitive' as const,
            };
            return {
              OR: [
                { company_name: wordContains },
                { first_name: wordContains },
                { last_name: wordContains },
              ],
            };
          }),
        },
        select,
        take,
      }),
    ]);
    return [...invoices, ...orders, ...vehicles, ...customers].map(
      (row) => row.id,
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

  /** Stored result of the last integrity check; reads only, never walks the chain. */
  async getIntegrity(): Promise<AuditIntegrityResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const check = await this.prisma.auditIntegrityCheck.findFirst({
      where: { tenant_id: tenantId },
    });
    return toIntegrityResponse(check);
  }

  /**
   * Runs the integrity job for the tenant: the trigger on audit_integrity_checks chains pending rows and verifies
   * incrementally from the stored head (full re-walk once a day), so the chain hash is defined in SQL only.
   */
  async runIntegrityCheck(): Promise<AuditIntegrityResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const check = await this.prisma.auditIntegrityCheck.upsert({
      where: { tenant_id: tenantId },
      create: { tenant_id: tenantId },
      update: { checked_at: new Date() },
    });
    return toIntegrityResponse(check);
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
        actor_role: authUser?.role ?? null,
        actor_type: actorType,
        ...requestFields(requestMeta, params.source),
        before: jsonOrNull(
          applyAuditFieldPolicy(params.entityType, params.before),
        ),
        after: jsonOrNull(
          applyAuditFieldPolicy(params.entityType, params.after),
        ),
        diff: jsonOrNull(
          applyAuditFieldPolicyToDiff(params.entityType, params.diff),
        ),
      },
    });
  }
}

type IntegrityRow = {
  status: string;
  checked_entries: number;
  first_broken_index: number | null;
  checked_at: Date;
};

function toIntegrityResponse(
  check: IntegrityRow | null,
): AuditIntegrityResponseDto {
  if (!check) {
    return {
      status: 'UNCHECKED',
      checkedEntries: 0,
      checkedAt: null,
      firstBrokenIndex: null,
      retentionYears: AUDIT_RETENTION_YEARS,
    };
  }
  return {
    status: check.status === 'OK' ? 'OK' : 'BROKEN',
    checkedEntries: check.checked_entries,
    checkedAt: check.checked_at.toISOString(),
    firstBrokenIndex: check.first_broken_index,
    retentionYears: AUDIT_RETENTION_YEARS,
  };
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
