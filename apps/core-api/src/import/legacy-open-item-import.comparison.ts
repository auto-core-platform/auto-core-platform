import {
  ImportRowAction,
  LegacyDocumentType,
  MigrationRunStatus,
  Prisma,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { planTechnicalRetry } from './import-technical-retry.js';
import type { OpenItemSnapshotComparison } from './import.types.js';
import { loadCurrentSnapshotDays } from './legacy-open-item-import.dry-run.js';
import type {
  NormalizedOpenItemRow,
  OpenItemInstalment,
} from './legacy-open-item-import.logic.js';

/** One open item of either side, reduced to what the comparison looks at. */
export type ComparedOpenItem = {
  source_system: string;
  external_id: string;
  remaining_amount: string;
  /** Everything that makes an item "changed"; balance_as_of differs in every file and is left out. */
  fingerprint: string;
};

export function openItemFingerprint(item: {
  doc_no: string;
  doc_date: string;
  due_date: string | null;
  customer_id: string | null;
  original_amount: string;
  remaining_amount: string;
  instalments: OpenItemInstalment[];
}): string {
  return JSON.stringify([
    item.doc_no,
    item.doc_date,
    item.due_date,
    item.customer_id,
    item.original_amount,
    item.remaining_amount,
    item.instalments.map((entry) => [entry.due_date, entry.remaining_amount]),
  ]);
}

function sum(items: ComparedOpenItem[]): string {
  return items
    .reduce(
      (total, item) => total.plus(item.remaining_amount),
      new Prisma.Decimal(0),
    )
    .toFixed(2);
}

/** Items are the same when source system and external id match. */
const keyOf = (item: ComparedOpenItem) =>
  JSON.stringify([item.source_system, item.external_id]);

export function compareOpenItemSnapshots(input: {
  current: ComparedOpenItem[];
  incoming: ComparedOpenItem[];
  sourceSystem: string;
  currentAsOf: string | null;
}): OpenItemSnapshotComparison {
  const { current, incoming, sourceSystem, currentAsOf } = input;
  const before = new Map(current.map((item) => [keyOf(item), item]));
  const matched = incoming.filter((item) => before.has(keyOf(item)));
  const removed = current.length - matched.length;
  const sources = [
    ...new Set(current.map((item) => item.source_system)),
  ].sort();
  return {
    current_count: current.length,
    current_sum: sum(current),
    current_as_of: currentAsOf,
    current_sources: sources,
    incoming_count: incoming.length,
    incoming_sum: sum(incoming),
    removed,
    added: incoming.length - matched.length,
    changed: matched.filter(
      (item) => before.get(keyOf(item))?.fingerprint !== item.fingerprint,
    ).length,
    large_drop: removed * 2 > current.length,
    source_changed: sources.some((source) => source !== sourceSystem),
  };
}

export function needsSnapshotConfirmation(
  comparison: OpenItemSnapshotComparison | null | undefined,
): boolean {
  return Boolean(comparison?.large_drop || comparison?.source_changed);
}

const day = (value: Date | null): string | null =>
  value ? value.toISOString().slice(0, 10) : null;

/** The published items of one legal entity of the tenant that this job's publish would replace. */
async function loadCurrentItems(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
): Promise<ComparedOpenItem[]> {
  const documents = await prisma.legacyDocument.findMany({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      doc_type: LegacyDocumentType.OPEN_ITEM,
      superseded_by_run_id: null,
      migration_run: { is: { status: MigrationRunStatus.APPLIED } },
    },
    select: {
      source_system: true,
      external_id: true,
      doc_no: true,
      doc_date: true,
      due_date: true,
      customer_id: true,
      gross_total: true,
      remaining_amount: true,
      payload_json: true,
    },
  });
  return documents.map((document) => {
    const remaining = (
      document.remaining_amount ?? new Prisma.Decimal(0)
    ).toFixed(2);
    return {
      source_system: document.source_system,
      external_id: document.external_id,
      remaining_amount: remaining,
      fingerprint: openItemFingerprint({
        doc_no: document.doc_no,
        doc_date: day(document.doc_date) as string,
        due_date: day(document.due_date),
        customer_id: document.customer_id,
        original_amount: document.gross_total.toFixed(2),
        remaining_amount: remaining,
        instalments:
          (document.payload_json as { instalments?: OpenItemInstalment[] })
            ?.instalments ?? [],
      }),
    };
  });
}

/**
 * Compares the job's planned rows with the current snapshot of the legal entity the file belongs to.
 * Null when the job plans no item. Rows that failed technically count as part of the file: a
 * re-apply retries them, but restores their action only after this check.
 */
export async function loadOpenItemComparison(
  prisma: PrismaService,
  tenantId: string,
  job: { id: string; source_system: string },
): Promise<OpenItemSnapshotComparison | null> {
  const rows = await prisma.importJobRow.findMany({
    where: {
      tenant_id: tenantId,
      import_job_id: job.id,
      action: { in: [ImportRowAction.CREATE, ImportRowAction.ERROR] },
    },
    select: {
      row_no: true,
      action: true,
      entity_id: true,
      errors_json: true,
      normalized_json: true,
    },
  });
  const failed = rows.filter((row) => row.action === ImportRowAction.ERROR);
  const retried = new Set(planTechnicalRetry(failed).rowNos);
  const items = rows
    .filter(
      (row) => row.action !== ImportRowAction.ERROR || retried.has(row.row_no),
    )
    .map((row) => row.normalized_json as unknown as NormalizedOpenItemRow);
  const legalEntityId = items[0]?.legal_entity_id;
  if (!legalEntityId) {
    return null;
  }
  const [current, days] = await Promise.all([
    loadCurrentItems(prisma, tenantId, legalEntityId),
    loadCurrentSnapshotDays(prisma, tenantId),
  ]);
  return compareOpenItemSnapshots({
    current,
    incoming: items.map((item) => ({
      source_system: job.source_system,
      external_id: item.external_id,
      remaining_amount: item.remaining_amount,
      fingerprint: openItemFingerprint(item),
    })),
    sourceSystem: job.source_system,
    currentAsOf: days.get(legalEntityId) ?? null,
  });
}
