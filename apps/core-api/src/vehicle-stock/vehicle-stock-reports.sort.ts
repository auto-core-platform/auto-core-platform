import { Prisma } from '@prisma/client';

export type ReportSortDirection = 'asc' | 'desc';
export type ReportSort<F extends string> = {
  field: F;
  direction: ReportSortDirection;
};

export const AGE_REPORT_SORT_FIELDS = [
  'cost_basis',
  'days_in_stock',
  'asking_price',
] as const;
export const MARGIN_REPORT_SORT_FIELDS = [
  'invoice_date',
  'gross_margin_eur',
  'gross_margin_percent',
] as const;

export type AgeReportSortField = (typeof AGE_REPORT_SORT_FIELDS)[number];
export type MarginReportSortField = (typeof MARGIN_REPORT_SORT_FIELDS)[number];

/** Validation pattern for `sort=<field>:<asc|desc>` of a report. */
export function sortPattern(fields: readonly string[]): RegExp {
  return new RegExp(`^(${fields.join('|')}):(asc|desc)$`);
}

/** Parses an already validated `field:direction` value; undefined keeps the default order. */
export function parseReportSort<F extends string>(
  value: string | undefined,
  fields: readonly F[],
): ReportSort<F> | undefined {
  if (!value) return undefined;
  const [field, direction] = value.split(':');
  if (!fields.includes(field as F)) return undefined;
  return {
    field: field as F,
    direction: direction === 'desc' ? 'desc' : 'asc',
  };
}

/**
 * Ids of one page ordered by a value that Prisma cannot order by in the database
 * (a computed margin, the latest draft price). Unknown values always sort last.
 */
export function pageIdsByValue(
  items: ReadonlyArray<{ id: string; value: Prisma.Decimal | null }>,
  direction: ReportSortDirection,
  skip: number,
  limit: number,
): string[] {
  const factor = direction === 'desc' ? -1 : 1;
  return [...items]
    .sort((a, b) => {
      if (a.value === null || b.value === null) {
        if (a.value === b.value) return a.id.localeCompare(b.id);
        return a.value === null ? 1 : -1;
      }
      return a.value.cmp(b.value) * factor || a.id.localeCompare(b.id);
    })
    .slice(skip, skip + limit)
    .map((item) => item.id);
}

/** Rows re-ordered to the id order of a page. */
export function reorderByIds<T extends { id: string }>(
  rows: readonly T[],
  ids: readonly string[],
): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}
