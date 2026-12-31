/** Deliveries read for one page; one larger group still gets its own page. */
const MAX_PAGE_DELIVERIES = 2000;

/** First day of the month (YYYY-MM) and of the next one, as a date column stores them. */
export function monthRange(month: string): { gte: Date; lt: Date } {
  const gte = new Date(`${month}-01T00:00:00.000Z`);
  const lt = new Date(gte);
  lt.setUTCMonth(lt.getUTCMonth() + 1);
  return { gte, lt };
}

/** Whole groups in the given order; a group is never divided. */
export function pagesOf<T extends { deliveryCount: number }>(
  groups: readonly T[],
  maxGroups: number,
): T[][] {
  const pages: T[][] = [];
  let deliveries = 0;
  for (const group of groups) {
    const current = pages.at(-1);
    const fits =
      current !== undefined &&
      current.length < maxGroups &&
      deliveries + group.deliveryCount <= MAX_PAGE_DELIVERIES;
    if (fits) {
      current.push(group);
      deliveries += group.deliveryCount;
    } else {
      pages.push([group]);
      deliveries = group.deliveryCount;
    }
  }
  return pages;
}

/** The wanted page, counted from 1, or the last one when there are fewer. */
export function pageAt<T>(
  pages: readonly T[][],
  wanted: number,
): { page: number; pageCount: number; groups: T[] } {
  const pageCount = Math.max(pages.length, 1);
  const page = Math.min(wanted, pageCount);
  return { page, pageCount, groups: pages[page - 1] ?? [] };
}
