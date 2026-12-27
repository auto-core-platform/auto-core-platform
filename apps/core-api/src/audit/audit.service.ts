import { Injectable } from '@nestjs/common';
import { AuditActorType, AuditLogAction, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import {
  QueryAuditLogsDto,
  AuditLogListResponseDto,
  AuditLogResponseDto,
  AuditEntityTypeListResponseDto,
  AuditIntegrityResponseDto,
} from './dto/index.js';
import {
  canonicalAuditEntityType,
  canonicalAuditEntityTypes,
} from './audit-entity-type.util.js';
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
import { findAuditNoiseRowIds } from './audit-noise.query.js';
import {
  AuditAnchorService,
  type AuditAnchorState,
} from './audit-anchor.service.js';
import { AuditQueryBuilder } from './audit-query.builder.js';
import {
  findErasedCustomerIds,
  withLoanerBookingReadPolicy,
} from './audit-erased-customers.js';
import { withLegalEntityLabels } from './audit-legal-entity-label.js';
import { resolveAuditEntityLabels } from './audit-entity-label.resolver.js';

const SEARCH_RESOLVE_LIMIT = 50;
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
  /** Fields the history list names as changed. */
  changedFields?: string[];
  /** Names of fields whose values were removed; never the values. */
  redactedFields?: string[];
};

/** Minimum retention shown to users; nothing in the app purges audit entries (ADR-0048). */
export const AUDIT_RETENTION_YEARS = 7;

function maskErasedCustomerRow<
  T extends Pick<
    AuditLogResponseDto,
    'entityLabel' | 'before' | 'after' | 'diff'
  >,
>(row: T): T {
  return { ...row, entityLabel: null, before: null, after: null, diff: null };
}

@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly anchors: AuditAnchorService,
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
    const erasedForSearch = query.search?.trim()
      ? await findErasedCustomerIds(this.prisma, tenantId)
      : new Set<string>();
    const matchedActorUserIds = await this.findActorUserIdsByName(
      tenantId,
      query.search,
    );
    const where = AuditQueryBuilder.buildWhere(
      tenantId,
      query,
      matchedEntityIds,
      matchedActorUserIds,
      [...erasedForSearch],
    );
    if (query.onlyRealChanges) {
      const noiseIds =
        !query.action || query.action === AuditLogAction.UPDATE
          ? await findAuditNoiseRowIds(this.prisma, where)
          : [];
      if (noiseIds.length > 0) {
        const existing = where.AND
          ? Array.isArray(where.AND)
            ? where.AND
            : [where.AND]
          : [];
        where.AND = [...existing, { NOT: { id: { in: noiseIds } } }];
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
    const entityLabels = await resolveAuditEntityLabels(
      this.prisma,
      tenantId,
      await this.siteContext.listAuthorizedSiteIds(),
      records,
    );
    const labelled = await withLegalEntityLabels(
      this.prisma,
      tenantId,
      records,
    );
    const response = AuditQueryBuilder.buildPaginatedResponse(
      labelled.map(withLoanerBookingReadPolicy),
      total,
      pagination,
      deleted,
      actorNames,
      entityLabels,
    );
    return this.withCustomerPrivacy(tenantId, response);
  }

  /**
   * Customer rows hold no name (AUT-2665): the label is read from the live customer. Rows of erased customers lose
   * their label and snapshots, so rows written before the field policy do not expose personal data either.
   */
  private async withCustomerPrivacy(
    tenantId: string,
    response: AuditLogListResponseDto,
  ): Promise<AuditLogListResponseDto> {
    const customerIds = [
      ...new Set(
        response.data
          .filter(
            (row) => canonicalAuditEntityType(row.entityType) === 'Customer',
          )
          .map((row) => row.entityId),
      ),
    ];
    if (customerIds.length === 0) return response;
    const erased = await findErasedCustomerIds(
      this.prisma,
      tenantId,
      customerIds,
    );
    const liveIds = customerIds.filter((id) => !erased.has(id));
    const live =
      liveIds.length === 0
        ? []
        : await this.prisma.customer.findMany({
            where: { tenant_id: tenantId, id: { in: liveIds } },
            select: {
              id: true,
              company_name: true,
              first_name: true,
              last_name: true,
            },
          });
    const labels = new Map(
      live.map((customer) => [
        customer.id,
        customer.company_name?.trim() ||
          `${customer.first_name} ${customer.last_name}`.trim(),
      ]),
    );
    return {
      ...response,
      data: response.data.map((row) => {
        if (canonicalAuditEntityType(row.entityType) !== 'Customer') return row;
        if (erased.has(row.entityId)) {
          return maskErasedCustomerRow(row);
        }
        return { ...row, entityLabel: labels.get(row.entityId) ?? null };
      }),
    };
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
    const [invoices, creditNotes, orders, vehicles, customers] =
      await Promise.all([
        this.prisma.invoice.findMany({
          where: {
            tenant_id: tenantId,
            OR: [{ invoice_number: contains }, { draft_number: contains }],
          },
          select,
          take,
        }),
        this.prisma.creditNote.findMany({
          where: { tenant_id: tenantId, credit_number: contains },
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
    return [
      ...invoices,
      ...creditNotes,
      ...orders,
      ...vehicles,
      ...customers,
    ].map((row) => row.id);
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
    return toIntegrityResponse(check, await this.anchors.compare(tenantId));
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
    const anchor =
      check.status === 'OK'
        ? await this.anchors.anchorVerifiedHead(tenantId, {
            index: check.verified_index,
            hash: check.verified_hash,
          })
        : await this.anchors.compare(tenantId);
    return toIntegrityResponse(check, anchor);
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
        ...(params.changedFields
          ? { changed_fields: params.changedFields }
          : {}),
        ...(params.redactedFields
          ? { redacted_fields: params.redactedFields }
          : {}),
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
  anchor: AuditAnchorState,
): AuditIntegrityResponseDto {
  if (!check) {
    return {
      status: 'UNCHECKED',
      checkedEntries: 0,
      checkedAt: null,
      firstBrokenIndex: null,
      ...anchor,
      retentionYears: AUDIT_RETENTION_YEARS,
    };
  }
  return {
    status: check.status === 'OK' ? 'OK' : 'BROKEN',
    checkedEntries: check.checked_entries,
    checkedAt: check.checked_at.toISOString(),
    firstBrokenIndex: check.first_broken_index,
    ...anchor,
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
