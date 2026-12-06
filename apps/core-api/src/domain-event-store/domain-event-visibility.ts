import { ForbiddenException } from '@nestjs/common';
import type { DomainEvent, Prisma } from '@prisma/client';
import type { ServiceJobPolicy } from '../auth/types/authenticated-user.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { DOMAIN_EVENT_TYPES } from './domain-event.constants.js';

export const DOMAIN_EVENT_QUERY_POOL = Symbol('DOMAIN_EVENT_QUERY_POOL');

export type DomainEventQueryPool = {
  query<T extends Record<string, unknown>>(
    sql: string,
    values: unknown[],
  ): Promise<{ rows: T[] }>;
};

export type VisibleDomainEventsQuery = {
  tenantId: string;
  afterSequence?: bigint;
  afterCursor?: { sequence: bigint; id: string };
  limit: number;
} & (
  | { siteIds: readonly string[]; eventType?: string; serviceJobPolicy?: never }
  | { siteIds?: never; eventType?: never; serviceJobPolicy: ServiceJobPolicy }
);

/** Event type a job may read; `undefined` means every type of its own tenant (webhook fan-out). */
const SERVICE_JOB_EVENT: Record<ServiceJobPolicy, string | undefined> = {
  'workshop-estimate-decided': DOMAIN_EVENT_TYPES.workshopEstimateDecidedV1,
  'webhook-fanout': undefined,
};

function authorizeServiceQuery(
  tenantId: string,
  policy: ServiceJobPolicy,
): string | undefined {
  const user = TenantContextStorage.getUser();
  if (
    user?.tenantId !== tenantId ||
    !('servicePrincipal' in user) ||
    user.servicePrincipal?.kind !== 'worker' ||
    user.servicePrincipal.policy !== policy
  ) {
    throw new ForbiddenException(
      'This domain event query requires an authorized job.',
    );
  }
  return SERVICE_JOB_EVENT[policy];
}

function authorizedEventType(
  query: VisibleDomainEventsQuery,
): string | undefined {
  if (query.serviceJobPolicy) {
    return authorizeServiceQuery(query.tenantId, query.serviceJobPolicy);
  }
  const user = TenantContextStorage.getUser();
  if (
    !query.siteIds ||
    (user && 'servicePrincipal' in user && user.servicePrincipal)
  ) {
    throw new ForbiddenException(
      'This domain event query requires member site scope.',
    );
  }
  return query.eventType;
}

type RawDomainEventRow = {
  id: string;
  sequence: string | bigint;
  event_type: string;
  schema_version: number;
  tenant_id: string;
  site_id: string;
  entity_id: string;
  occurred_at: Date | string;
  trace_id: string;
  occurrence_key: string;
  payload: Prisma.JsonValue | null;
};

/**
 * Queries `domain_events` in monotonic `(sequence, id)` order. Because `appendInTx` holds a
 * per-tenant `pg_advisory_xact_lock` until commit, same-tenant commit order follows `sequence`
 * order and standard MVCC visibility prevents readers from skipping uncommitted events (AUT-1052).
 */
export async function queryVisibleDomainEvents(
  query: VisibleDomainEventsQuery,
  pool: DomainEventQueryPool,
): Promise<DomainEvent[]> {
  const eventType = authorizedEventType(query);
  if (query.siteIds && query.siteIds.length === 0) {
    return [];
  }

  const values: unknown[] = [query.tenantId];
  const conditions: string[] = ['"tenant_id" = $1'];

  if (query.siteIds) {
    values.push([...query.siteIds]);
    conditions.push(`"site_id" = ANY($${values.length}::text[])`);
  }

  if (eventType) {
    values.push(eventType);
    conditions.push(`"event_type" = $${values.length}`);
  }

  if (query.afterCursor) {
    values.push(query.afterCursor.sequence.toString());
    const seqParam = `$${values.length}::bigint`;
    values.push(query.afterCursor.id);
    const idParam = `$${values.length}`;
    conditions.push(
      `("sequence" > ${seqParam} OR ("sequence" = ${seqParam} AND "id" > ${idParam}))`,
    );
  } else if (query.afterSequence !== undefined) {
    values.push(query.afterSequence.toString());
    conditions.push(`"sequence" > $${values.length}::bigint`);
  }

  values.push(Math.max(1, Math.floor(query.limit)));
  const limitParam = `$${values.length}::int`;

  const sql = `
    SELECT
      "id",
      "sequence",
      "event_type",
      "schema_version",
      "tenant_id",
      "site_id",
      "entity_id",
      "occurred_at",
      "trace_id"::text AS "trace_id",
      "occurrence_key",
      "payload"
    FROM "domain_events"
    WHERE ${conditions.join(' AND ')}
    ORDER BY "sequence" ASC, "id" ASC
    LIMIT ${limitParam}
  `;

  const result = await pool.query<RawDomainEventRow>(sql, values);
  return result.rows.map((row) => ({
    ...row,
    sequence:
      typeof row.sequence === 'bigint' ? row.sequence : BigInt(row.sequence),
    occurred_at:
      row.occurred_at instanceof Date
        ? row.occurred_at
        : new Date(row.occurred_at),
  }));
}
