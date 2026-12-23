import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  sumToMoney,
  type LegacyOpenItemLegalEntity,
} from './legacy-open-item.view.js';

type SnapshotDay = { legal_entity_id: string | null; as_of: string | null };

/** Every legal entity in the snapshot with its own balance date (one current run per legal entity). */
export async function snapshotDays(
  prisma: PrismaService,
  where: Prisma.LegacyDocumentWhereInput,
): Promise<SnapshotDay[]> {
  const groups = await prisma.legacyDocument.groupBy({
    by: ['legal_entity_id'],
    where,
  });
  return Promise.all(
    groups.map(async ({ legal_entity_id }) => {
      const row = await prisma.legacyDocument.findFirst({
        where: { ...where, legal_entity_id },
        select: { payload_json: true },
      });
      const payload = row?.payload_json as { balance_as_of?: string } | null;
      return { legal_entity_id, as_of: payload?.balance_as_of ?? null };
    }),
  );
}

/** The oldest balance date of the snapshot, and whether the legal entities differ. */
export function oldestSnapshotDay(days: SnapshotDay[]) {
  const dates = [
    ...new Set(days.flatMap(({ as_of }) => (as_of ? [as_of] : []))),
  ].sort();
  return { as_of: dates[0] ?? null, mixed_as_of: dates.length > 1 };
}

/**
 * Balance date per legal entity of the whole snapshot, with count and signed sum of the filtered
 * items; sorted by name. `filtered` and `all` carry the tenant scope.
 */
export async function legalEntitySummaries(
  prisma: PrismaService,
  tenantId: string,
  all: Prisma.LegacyDocumentWhereInput,
  filtered: Prisma.LegacyDocumentWhereInput,
): Promise<LegacyOpenItemLegalEntity[]> {
  const [days, sums] = await Promise.all([
    snapshotDays(prisma, all),
    prisma.legacyDocument.groupBy({
      by: ['legal_entity_id'],
      where: filtered,
      _sum: { remaining_amount: true },
      _count: { _all: true },
    }),
  ]);
  const ids = days.flatMap((day) => day.legal_entity_id ?? []);
  const entities = await prisma.legalEntity.findMany({
    where: { tenant_id: tenantId, id: { in: ids } },
    select: { id: true, name: true },
  });
  const names = new Map(entities.map((entity) => [entity.id, entity.name]));
  return days
    .flatMap(({ legal_entity_id, as_of }) => {
      if (!legal_entity_id) return [];
      const sum = sums.find(
        (group) => group.legal_entity_id === legal_entity_id,
      );
      return [
        {
          legal_entity_id,
          name: names.get(legal_entity_id) ?? '',
          as_of,
          count: sum?._count._all ?? 0,
          remaining_amount: sumToMoney(sum?._sum.remaining_amount ?? null),
        },
      ];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
