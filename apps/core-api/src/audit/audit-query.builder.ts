import { BadRequestException } from '@nestjs/common';
import { Prisma, type AuditLog } from '@prisma/client';
import { auditEntityTypeSpellings } from './audit-entity-type.util.js';
import { redactAuditSecrets } from './audit-redaction.util.js';
import type { AuditJsonValue } from './audit.types.js';
import type {
  AuditSortField,
  QueryAuditLogsDto,
  AuditLogListResponseDto,
  AuditLogResponseDto,
} from './dto/index.js';

const AUDIT_SORT_COLUMNS = {
  occurredAt: 'occurred_at',
  action: 'action',
  entityType: 'entity_type',
  entityId: 'entity_id',
} as const satisfies Record<AuditSortField, string>;

export interface AuditPaginationParams {
  page: number;
  limit: number;
  skip: number;
  take: number;
}

const parseDateFilter = (field: string, value: string): Date => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(
      `${field} must be YYYY-MM-DD or a full ISO-8601 timestamp`,
    );
  }
  return date;
};

export const redactAuditResponseValue = (
  value: unknown,
  pathPrefix: string,
): { value: unknown; redactedPaths: string[] } => {
  if (value === null || value === undefined) {
    return { value: value ?? null, redactedPaths: [] };
  }

  const redacted = redactAuditSecrets(value as AuditJsonValue);
  return {
    value: redacted.value,
    redactedPaths: redacted.redactedPaths.map((path) =>
      pathPrefix ? `${pathPrefix}.${path}` : path,
    ),
  };
};

export function mapAuditLogRecordToDto(
  record: AuditLog,
  actorName: string | null = null,
  resolvedLabel: string | null = null,
): AuditLogResponseDto {
  const redactedBefore = redactAuditResponseValue(record.before, 'before');
  const redactedAfter = redactAuditResponseValue(record.after, 'after');
  const redactedDiff = redactAuditResponseValue(record.diff, 'diff');
  const redactedFields = Array.isArray(record.redacted_fields)
    ? (record.redacted_fields as string[])
    : [];

  return {
    id: record.id,
    tenantId: record.tenant_id,
    entityType: record.entity_type,
    entityId: record.entity_id,
    // A stored label (older rows) wins; otherwise the label read from the live record. Never written back.
    entityLabel: record.entity_label ?? resolvedLabel,
    action: record.action,
    actorUserId: record.actor_user_id,
    actorName,
    actorRole: record.actor_role,
    actorType: record.actor_type,
    requestId: record.request_id,
    source: record.source,
    ipAddress: record.ip_address,
    userAgent: record.user_agent,
    before: redactedBefore.value,
    after: redactedAfter.value,
    diff: redactedDiff.value,
    changedFields: Array.isArray(record.changed_fields)
      ? (record.changed_fields as string[])
      : null,
    redactedFields: [
      ...new Set([
        ...redactedFields,
        ...redactedBefore.redactedPaths,
        ...redactedAfter.redactedPaths,
        ...redactedDiff.redactedPaths,
      ]),
    ].sort(),
    occurredAt: record.occurred_at,
  };
}

export class AuditQueryBuilder {
  static readonly DEFAULT_PAGE = 1;
  static readonly DEFAULT_LIMIT = 20;

  static resolvePagination(
    page?: number,
    limit?: number,
  ): AuditPaginationParams {
    const resolvedPage = page && page > 0 ? page : this.DEFAULT_PAGE;
    const resolvedLimit = limit && limit > 0 ? limit : this.DEFAULT_LIMIT;
    const skip = (resolvedPage - 1) * resolvedLimit;

    return {
      page: resolvedPage,
      limit: resolvedLimit,
      skip,
      take: resolvedLimit,
    };
  }

  static buildWhere(
    tenantId: string,
    query: QueryAuditLogsDto,
    matchedEntityIds: readonly string[] = [],
    matchedActorUserIds: readonly string[] = [],
    erasedCustomerIds: readonly string[] = [],
  ): Prisma.AuditLogWhereInput {
    const where: Prisma.AuditLogWhereInput = {
      tenant_id: tenantId,
    };

    if (query.entityType) {
      const spellings = auditEntityTypeSpellings(query.entityType);
      where.entity_type =
        spellings.length === 1 ? spellings[0] : { in: spellings };
    }

    if (query.entityId) {
      where.entity_id = query.entityId;
    }

    if (query.action) {
      where.action = query.action;
    }

    if (query.actorUserId) {
      where.actor_user_id = query.actorUserId;
    }

    const dateFilter = this.buildDateFilter(query.startDate, query.endDate);
    if (dateFilter) {
      where.occurred_at = dateFilter;
    }

    const searchFilter = this.buildSearchFilter(query.search);
    if (searchFilter) {
      where.OR = [
        ...searchFilter,
        ...(matchedEntityIds.length > 0
          ? [{ entity_id: { in: [...matchedEntityIds] } }]
          : []),
        ...(matchedActorUserIds.length > 0
          ? [{ actor_user_id: { in: [...matchedActorUserIds] } }]
          : []),
      ];
    }

    // AUT-2665: an erased customer cannot be found by search, whatever old rows still carry.
    if (searchFilter && erasedCustomerIds.length > 0) {
      where.NOT = {
        entity_type: { in: auditEntityTypeSpellings('Customer') },
        entity_id: { in: [...erasedCustomerIds] },
      };
    }

    return where;
  }

  static computeWhere(
    tenantId: string,
    query: QueryAuditLogsDto,
  ): Prisma.AuditLogWhereInput {
    return this.buildWhere(tenantId, query);
  }

  static buildDateFilter(
    startDate?: string,
    endDate?: string,
  ): Prisma.DateTimeFilter | undefined {
    if (!startDate && !endDate) {
      return undefined;
    }

    const filter: Prisma.DateTimeFilter = {};
    if (startDate) {
      filter.gte = parseDateFilter('startDate', startDate);
    }
    if (endDate) {
      filter.lte = parseDateFilter('endDate', endDate);
    }
    return filter;
  }

  static buildSearchFilter(
    search?: string,
  ): Prisma.AuditLogWhereInput[] | undefined {
    if (!search || search.trim().length === 0) {
      return undefined;
    }

    const trimmed = search.trim();
    return [
      { entity_type: { contains: trimmed, mode: 'insensitive' } },
      { entity_id: { contains: trimmed, mode: 'insensitive' } },
      { entity_label: { contains: trimmed, mode: 'insensitive' } },
      { request_id: { contains: trimmed, mode: 'insensitive' } },
    ];
  }

  static buildOrderBy(
    query: Pick<QueryAuditLogsDto, 'sortField' | 'sortDirection'> = {},
  ): Prisma.AuditLogOrderByWithRelationInput[] {
    const direction = query.sortDirection ?? 'desc';
    const column = AUDIT_SORT_COLUMNS[query.sortField ?? 'occurredAt'];
    // Stable tie-break so pages never repeat or skip rows.
    return [{ [column]: direction }, { id: direction }];
  }

  static mapRecordToDto(
    record: AuditLog,
    actorName: string | null = null,
    resolvedLabel: string | null = null,
  ): AuditLogResponseDto {
    return mapAuditLogRecordToDto(record, actorName, resolvedLabel);
  }

  static entityKey(entityType: string, entityId: string): string {
    return JSON.stringify([entityType, entityId]);
  }

  static buildPaginatedResponse(
    records: AuditLog[],
    total: number,
    pagination: AuditPaginationParams,
    deletedEntityKeys: ReadonlySet<string> = new Set(),
    actorNames: ReadonlyMap<string, string> = new Map(),
    entityLabels: ReadonlyMap<string, string> = new Map(),
  ): AuditLogListResponseDto {
    const totalPages = Math.ceil(total / pagination.limit) || 1;

    return {
      data: records.map((record) => ({
        ...this.mapRecordToDto(
          record,
          (record.actor_user_id && actorNames.get(record.actor_user_id)) ||
            null,
          entityLabels.get(
            AuditQueryBuilder.entityKey(record.entity_type, record.entity_id),
          ) ?? null,
        ),
        entityDeleted: deletedEntityKeys.has(
          AuditQueryBuilder.entityKey(record.entity_type, record.entity_id),
        ),
      })),
      meta: {
        total,
        page: pagination.page,
        limit: pagination.limit,
        totalPages,
      },
    };
  }
}
