import { AuditLogAction, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { auditEntityTypeSpellings } from './audit-entity-type.util.js';
import type { QueryAuditLogsDto } from './dto/index.js';

/** Upper bound for the id list sent back as `NOT IN` (newest noise first). */
export const AUDIT_NOISE_ID_LIMIT = 30_000;

/**
 * AUT-2647: legacy noise rows are UPDATE entries whose after side lacks keys of
 * the before side (select-limited result compared with the full row). The
 * predicate runs in SQL (one read-only query, tenant-qualified); rows are never
 * changed.
 */
export async function findAuditNoiseRowIds(
  prisma: Pick<PrismaService, '$queryRaw'>,
  tenantId: string,
  query: QueryAuditLogsDto,
): Promise<string[]> {
  if (query.action && query.action !== AuditLogAction.UPDATE) {
    return [];
  }
  const conditions: Prisma.Sql[] = [
    Prisma.sql`tenant_id = ${tenantId}`,
    Prisma.sql`action = 'UPDATE'::"AuditLogAction"`,
    Prisma.sql`jsonb_typeof(before) = 'object'`,
    Prisma.sql`jsonb_typeof(after) = 'object'`,
  ];
  if (query.entityType) {
    conditions.push(
      Prisma.sql`entity_type IN (${Prisma.join(auditEntityTypeSpellings(query.entityType))})`,
    );
  }
  if (query.entityId) {
    conditions.push(Prisma.sql`entity_id = ${query.entityId}`);
  }
  if (query.actorUserId) {
    conditions.push(Prisma.sql`actor_user_id = ${query.actorUserId}`);
  }
  if (query.startDate) {
    conditions.push(Prisma.sql`occurred_at >= ${new Date(query.startDate)}`);
  }
  if (query.endDate) {
    conditions.push(Prisma.sql`occurred_at <= ${new Date(query.endDate)}`);
  }
  // eslint-disable-next-line no-restricted-syntax -- read-only, tenant-qualified jsonb key comparison that Prisma's typed JSON filters cannot express (AUT-2647).
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM audit_logs
    WHERE ${Prisma.join(conditions, ' AND ')}
      AND EXISTS (
        SELECT 1 FROM jsonb_object_keys(before) AS k
        WHERE NOT (after ? k)
      )
    ORDER BY occurred_at DESC
    LIMIT ${AUDIT_NOISE_ID_LIMIT}`;
  return rows.map((row) => row.id);
}
