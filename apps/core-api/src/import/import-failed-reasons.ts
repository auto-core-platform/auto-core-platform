import { ImportJobStatus, ImportRowAction, type Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

const PAGE_SIZE = 2000;

/** A text value that differs between the rows of one reason. */
const VARIES = '…';

export type ImportFailedReason = {
  code: string;
  field?: string;
  params?: Record<string, string>;
  count: number;
};

function firstIssue(
  errors: Prisma.JsonValue,
): Omit<ImportFailedReason, 'count'> | null {
  const first = Array.isArray(errors) ? errors[0] : null;
  if (!first || typeof first !== 'object' || Array.isArray(first)) return null;
  const { code, field, params } = first;
  if (typeof code !== 'string') return null;
  return {
    code,
    ...(typeof field === 'string' ? { field } : {}),
    ...(params && typeof params === 'object' && !Array.isArray(params)
      ? { params: params as Record<string, string> }
      : {}),
  };
}

function mergeParams(
  into: Record<string, string>,
  from: Record<string, string> | undefined,
): void {
  for (const [name, value] of Object.entries(into)) {
    if (from?.[name] !== value) into[name] = VARIES;
  }
}

/** Counts failed rows by their first error and its field, the most frequent first. */
export function tallyFailedReasons(
  groups: Map<string, ImportFailedReason>,
  rows: ReadonlyArray<{ errors_json: Prisma.JsonValue }>,
): void {
  for (const row of rows) {
    const issue = firstIssue(row.errors_json);
    if (!issue) continue;
    const key = `${issue.code}|${issue.field ?? ''}`;
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        ...issue,
        ...(issue.params ? { params: { ...issue.params } } : {}),
        count: 1,
      });
      continue;
    }
    group.count += 1;
    if (group.params) mergeParams(group.params, issue.params);
  }
}

/** The failed rows of a finished or failed job by reason; other jobs have none. */
export async function readFailedReasons(
  db: Pick<PrismaService, 'importJobRow'>,
  tenantId: string,
  job: { id: string; status: ImportJobStatus },
): Promise<ImportFailedReason[] | undefined> {
  if (
    job.status !== ImportJobStatus.APPLIED &&
    job.status !== ImportJobStatus.FAILED
  ) {
    return undefined;
  }
  const groups = new Map<string, ImportFailedReason>();
  let afterRowNo = 0;
  for (;;) {
    const rows = await db.importJobRow.findMany({
      where: {
        tenant_id: tenantId,
        import_job_id: job.id,
        action: ImportRowAction.ERROR,
        row_no: { gt: afterRowNo },
      },
      orderBy: { row_no: 'asc' },
      take: PAGE_SIZE,
      select: { row_no: true, errors_json: true },
    });
    tallyFailedReasons(groups, rows);
    if (rows.length < PAGE_SIZE) break;
    afterRowNo = rows[rows.length - 1].row_no;
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}
