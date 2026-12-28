import type { Prisma } from '@prisma/client';
import type { KeysetListPageResult } from '../../common/list-cursor/list-cursor-page.js';

/** Marks a cursor of the second segment; an empty rest means "start of that segment". */
const LATER_CURSOR_PREFIX = 'later.';

export type DuePageRequest = {
  where: Prisma.VehicleSaleWhereInput;
  cursor: string | undefined;
  limit: number;
  /** Set for the second segment, so its cursors never fit the first one. */
  segment?: 'later';
};

/**
 * One cursor page of the warranty-due list in two keyset segments (AUT-3672): first the cases without a future
 * resubmission day, then the ones that wait for their day. A page that ends the first segment is filled from the
 * second. Without `laterWhere` (an explicit other order) it is one plain keyset page.
 */
export async function fetchResubmissionOrderedPage<TRow>(
  fetchPage: (request: DuePageRequest) => Promise<KeysetListPageResult<TRow>>,
  {
    baseWhere,
    laterWhere,
    cursor,
    limit,
  }: {
    baseWhere: Prisma.VehicleSaleWhereInput;
    laterWhere: Prisma.VehicleSaleWhereInput | undefined;
    cursor: string | undefined;
    limit: number;
  },
): Promise<KeysetListPageResult<TRow>> {
  if (!laterWhere) return fetchPage({ where: baseWhere, cursor, limit });

  const fetchLater = async (laterCursor: string | undefined, take: number) => {
    const page = await fetchPage({
      where: { AND: [baseWhere, laterWhere] },
      cursor: laterCursor,
      limit: take,
      segment: 'later',
    });
    const { nextCursor } = page.meta;
    return {
      data: page.data,
      meta: {
        ...page.meta,
        limit,
        nextCursor: nextCursor && `${LATER_CURSOR_PREFIX}${nextCursor}`,
      },
    };
  };

  if (cursor?.startsWith(LATER_CURSOR_PREFIX)) {
    return fetchLater(
      cursor.slice(LATER_CURSOR_PREFIX.length) || undefined,
      limit,
    );
  }

  const now = await fetchPage({
    where: { AND: [baseWhere, { NOT: laterWhere }] },
    cursor,
    limit,
  });
  if (now.meta.hasNextPage) return now;

  const room = limit - now.data.length;
  const later = await fetchLater(undefined, Math.max(room, 1));
  if (room === 0) {
    return later.data.length === 0
      ? now
      : {
          data: now.data,
          meta: { limit, hasNextPage: true, nextCursor: LATER_CURSOR_PREFIX },
        };
  }
  return { data: [...now.data, ...later.data], meta: later.meta };
}
