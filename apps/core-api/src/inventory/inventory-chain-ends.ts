import type { Prisma } from '@prisma/client';

type LinkReader = {
  catalogItem: Pick<Prisma.TransactionClient['catalogItem'], 'findMany'>;
};

/** Longest supersession chain that is followed to its end. */
export const MAX_SUPERSESSION_HOPS = 10;

interface Walk {
  startId: string;
  nextId: string;
  seen: Set<string>;
}

/**
 * Chain end id per superseded part of a result page (AUT-3369). All chains are walked together with one
 * tenant-scoped read per hop level. A loop, a missing link or a chain over the hop limit has no end.
 */
export async function findChainEndIds(
  db: LinkReader,
  tenantId: string,
  parts: ReadonlyArray<{ id: string; superseded_by: { id: string } | null }>,
  maxHops: number,
): Promise<Map<string, string>> {
  const links = new Map(
    parts.map((part) => [part.id, part.superseded_by?.id ?? null]),
  );
  const ends = new Map<string, string>();
  let walks: Walk[] = parts.flatMap((part) =>
    part.superseded_by
      ? [
          {
            startId: part.id,
            nextId: part.superseded_by.id,
            seen: new Set([part.id]),
          },
        ]
      : [],
  );
  for (let hop = 0; walks.length && hop < maxHops; hop += 1) {
    await readLinks(db, tenantId, walks, links);
    walks = walks.flatMap((walk) => follow(walk, links, ends));
  }
  return ends;
}

/** Adds the links not read yet. */
async function readLinks(
  db: LinkReader,
  tenantId: string,
  walks: Walk[],
  links: Map<string, string | null>,
) {
  const unknown = [...new Set(walks.map((walk) => walk.nextId))].filter(
    (id) => !links.has(id),
  );
  if (!unknown.length) return;
  const rows = await db.catalogItem.findMany({
    where: { tenant_id: tenantId, id: { in: unknown } },
    select: { id: true, superseded_by_id: true },
  });
  for (const row of rows) links.set(row.id, row.superseded_by_id);
}

/** One hop: records a reached end, or returns the walk for the next level. */
function follow(
  walk: Walk,
  links: ReadonlyMap<string, string | null>,
  ends: Map<string, string>,
): Walk[] {
  const { startId, nextId, seen } = walk;
  const after = links.get(nextId);
  if (after === undefined || seen.has(nextId)) return [];
  if (after === null) {
    ends.set(startId, nextId);
    return [];
  }
  seen.add(nextId);
  return [{ startId, nextId: after, seen }];
}
