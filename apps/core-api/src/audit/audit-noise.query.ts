import { AuditLogAction, type Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

const NOISE_SCAN_CHUNK = 1000;
/** Newest UPDATE rows inspected per request (newest first, so recent noise is covered). */
export const AUDIT_NOISE_SCAN_LIMIT = 20_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True when the after side lacks a key of the before side (select-limited result vs full row). */
export function hasMissingAfterKeys(before: unknown, after: unknown): boolean {
  if (!isPlainObject(before) || !isPlainObject(after)) return false;
  return Object.keys(before).some((key) => !(key in after));
}

/**
 * AUT-2647: ids of legacy noise rows (UPDATE entries whose after side lacks keys
 * of the before side) among the rows the query already matches. Read only.
 */
export async function findAuditNoiseRowIds(
  prisma: Pick<PrismaService, 'auditLog'>,
  where: Prisma.AuditLogWhereInput,
): Promise<string[]> {
  const noiseIds: string[] = [];
  let cursor: string | undefined;
  for (let scanned = 0; scanned < AUDIT_NOISE_SCAN_LIMIT;) {
    const rows = await prisma.auditLog.findMany({
      where: { ...where, action: AuditLogAction.UPDATE },
      select: { id: true, before: true, after: true },
      orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
      take: NOISE_SCAN_CHUNK,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const row of rows) {
      if (hasMissingAfterKeys(row.before, row.after)) noiseIds.push(row.id);
    }
    scanned += rows.length;
    if (rows.length < NOISE_SCAN_CHUNK) break;
    cursor = rows[rows.length - 1].id;
  }
  return noiseIds;
}
