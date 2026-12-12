import { createHash } from 'node:crypto';
import {
  ImportEntityType,
  ImportJobStatus,
  ImportRowAction,
  MigrationRunStatus,
} from '@prisma/client';
import { ImportAuditWriter } from '../../import/import-audit.writer.js';
import type { ImportApplyRow } from '../../import/import-type-handler.js';
import {
  applyLegacyOpenItemRow,
  publishOpenItemSnapshot,
} from '../../import/legacy-open-item-import.apply.js';
import type {
  NormalizedOpenItemRow,
  OpenItemDocType,
  OpenItemInstalment,
} from '../../import/legacy-open-item-import.logic.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { service, type UiAuditSeedContext } from './ui-audit-context.js';
import { viennaDate } from './ui-audit-dates.js';
import type { UiAuditMasterData } from './ui-audit-master-data.js';

/** Idempotency key: the one demo snapshot job is found by this file name. */
export const UI_AUDIT_OPEN_ITEMS_FILE = 'UIA-open-items.csv';
const SOURCE_SYSTEM = 'UIA-LEGACY';
/** Paging of /finance/legacy-open-items starts at 50 rows, so this customer needs a second page. */
export const UI_AUDIT_PAGED_ITEM_COUNT = 55;

type ItemSpec = {
  key: string;
  customer: 'huber' | 'gruber' | 'wagner' | 'bau' | 'moser';
  type: OpenItemDocType;
  docOffset: number;
  /** Days relative to today; null = no due date. */
  dueOffset: number | null;
  original: string;
  remaining: string;
  instalments?: { dueOffset: number; remaining: string }[];
};

/** Typical open-item states; offsets are relative to today (Europe/Vienna). */
export const UI_AUDIT_OPEN_ITEM_SPECS: ItemSpec[] = [
  {
    key: 'OP-1',
    customer: 'huber',
    type: 'INVOICE',
    docOffset: -60,
    dueOffset: -30,
    original: '480.00',
    remaining: '480.00',
  },
  {
    key: 'OP-2',
    customer: 'huber',
    type: 'INVOICE',
    docOffset: -10,
    dueOffset: 20,
    original: '320.00',
    remaining: '320.00',
  },
  {
    key: 'OP-3',
    customer: 'gruber',
    type: 'INVOICE',
    docOffset: -45,
    dueOffset: -15,
    original: '900.00',
    remaining: '400.00',
  },
  {
    key: 'OP-4',
    customer: 'gruber',
    type: 'CREDIT_MEMO',
    docOffset: -20,
    dueOffset: null,
    original: '-150.00',
    remaining: '-150.00',
  },
  {
    key: 'OP-5',
    customer: 'wagner',
    type: 'PAYMENT',
    docOffset: -15,
    dueOffset: null,
    original: '-500.00',
    remaining: '-500.00',
  },
  {
    key: 'OP-6',
    customer: 'wagner',
    type: 'REMINDER_FEE',
    docOffset: -12,
    dueOffset: -5,
    original: '15.00',
    remaining: '15.00',
  },
  {
    key: 'OP-7',
    customer: 'bau',
    type: 'INVOICE',
    docOffset: -70,
    dueOffset: null,
    original: '1200.00',
    remaining: '800.00',
    instalments: [
      { dueOffset: -20, remaining: '400.00' },
      { dueOffset: 10, remaining: '400.00' },
    ],
  },
  {
    key: 'OP-8',
    customer: 'bau',
    type: 'INVOICE',
    docOffset: -90,
    dueOffset: -60,
    original: '250.00',
    remaining: '0.00',
  },
  {
    key: 'OP-9',
    customer: 'bau',
    type: 'REFUND',
    docOffset: -8,
    dueOffset: null,
    original: '75.00',
    remaining: '75.00',
  },
  ...Array.from(
    { length: UI_AUDIT_PAGED_ITEM_COUNT },
    (_, index): ItemSpec => ({
      key: `OP-P${index + 1}`,
      customer: 'moser',
      type: 'INVOICE',
      docOffset: -50 - (index % 20),
      dueOffset: -20 + (index % 40),
      original: `${100 + index}.00`,
      remaining: `${100 + index}.00`,
    }),
  ),
];

export function buildUiAuditOpenItems(
  specs: ItemSpec[],
  ids: {
    customers: Record<string, string>;
    legalEntityId: string;
    legalEntityName: string;
  },
  asOf: string,
  today = viennaDate(0),
): NormalizedOpenItemRow[] {
  const day = (offset: number) =>
    viennaDate(offset, new Date(`${today}T12:00:00.000Z`));
  return specs.map((spec) => {
    const instalments: OpenItemInstalment[] = (spec.instalments ?? []).map(
      (entry) => ({
        due_date: day(entry.dueOffset),
        remaining_amount: entry.remaining,
      }),
    );
    return {
      external_id: `UIA-${spec.key}`,
      document_external_id: null,
      customer_external_id: `UIA-${spec.customer}`,
      customer_id: ids.customers[spec.customer],
      legal_entity_code: ids.legalEntityName,
      legal_entity_id: ids.legalEntityId,
      site_code: null,
      item_type: spec.type,
      doc_no: spec.key,
      doc_date: day(spec.docOffset),
      due_date: spec.dueOffset === null ? null : day(spec.dueOffset),
      currency: 'EUR',
      original_amount: spec.original,
      remaining_amount: spec.remaining,
      balance_as_of: asOf,
      instalments,
      legal_hold: false,
    };
  });
}

/**
 * Seeds one open-item snapshot (AUT-1370) through the real import apply logic: job, rows, migration
 * run, `applyLegacyOpenItemRow` per row and `publishOpenItemSnapshot`. A second run adds nothing.
 */
export async function seedUiAuditLegacyOpenItems(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
): Promise<void> {
  const existing = await ctx.prisma.importJob.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      entity_type: ImportEntityType.LEGACY_OPEN_ITEM,
      file_name: UI_AUDIT_OPEN_ITEMS_FILE,
    },
    select: { id: true },
  });
  if (existing) {
    ctx.log('legacy open items: snapshot already imported');
    return;
  }
  const site = await ctx.prisma.site.findFirst({
    where: { tenant_id: ctx.tenantId, id: ctx.sites.main },
    select: { legal_entity: { select: { id: true, name: true } } },
  });
  if (!site?.legal_entity) {
    ctx.log('legacy open items: site MAIN has no legal entity, skipped');
    return;
  }
  const asOf = viennaDate(-3);
  const items = buildUiAuditOpenItems(
    UI_AUDIT_OPEN_ITEM_SPECS,
    {
      customers: master.customers,
      legalEntityId: site.legal_entity.id,
      legalEntityName: site.legal_entity.name,
    },
    asOf,
  );
  const audit = new ImportAuditWriter(service(ctx, TenantContextService));
  const actor = await ctx.prisma.user.findFirstOrThrow({
    where: {
      email: ctx.admin.email,
      memberships: { some: { tenant_id: ctx.tenantId } },
    },
    select: { id: true },
  });
  const actorUserId = actor.id;
  const totals = {
    rows: items.length,
    create: items.length,
    update: 0,
    skip: 0,
    error: 0,
  };
  await ctx.prisma.$transaction(
    async (tx) => {
      const sha = createHash('sha256')
        .update(JSON.stringify(items))
        .digest('hex');
      const run = await tx.migrationRun.create({
        data: {
          tenant_id: ctx.tenantId,
          source_system: SOURCE_SYSTEM,
          legal_entity_id: site.legal_entity.id,
          name: `Open items ${asOf}`,
          cutover_date: new Date(`${asOf}T00:00:00.000Z`),
          status: MigrationRunStatus.DRY_RUN_DONE,
          manifest_json: {
            kind: 'open_items_snapshot',
            open_items_as_of: asOf,
          },
          manifest_sha256: sha,
        },
      });
      const job = await tx.importJob.create({
        data: {
          tenant_id: ctx.tenantId,
          entity_type: ImportEntityType.LEGACY_OPEN_ITEM,
          source_system: SOURCE_SYSTEM,
          file_name: UI_AUDIT_OPEN_ITEMS_FILE,
          file_sha256: sha,
          status: ImportJobStatus.APPLYING,
          mapping_json: {},
          options_json: { cutover_date: asOf },
          totals_json: totals,
          migration_run_id: run.id,
          created_by: actorUserId,
        },
      });
      await audit.writeImportJobAudit(
        tx,
        ctx.tenantId,
        actorUserId,
        job.id,
        'created',
        totals,
      );
      await tx.importJobRow.createMany({
        data: items.map((item, index) => ({
          tenant_id: ctx.tenantId,
          import_job_id: job.id,
          row_no: index + 1,
          external_id: item.external_id,
          action: ImportRowAction.CREATE,
          normalized_json: item,
          apply_seq: index + 1,
        })),
      });
      for (const [index, item] of items.entries()) {
        const row: ImportApplyRow = {
          row_no: index + 1,
          apply_seq: index + 1,
          action: ImportRowAction.CREATE,
          entity_id: null,
          external_id: item.external_id,
          normalized_json: item,
        };
        await applyLegacyOpenItemRow(
          tx,
          {
            tenantId: ctx.tenantId,
            job: {
              id: job.id,
              source_system: SOURCE_SYSTEM,
              options_json: job.options_json,
            },
            actorUserId,
            audit,
          },
          row,
        );
      }
      await publishOpenItemSnapshot(tx, ctx.tenantId, run.id);
      await audit.writeImportJobAudit(
        tx,
        ctx.tenantId,
        actorUserId,
        job.id,
        'applied',
        totals,
      );
      await tx.importJob.updateMany({
        where: { id: job.id, tenant_id: ctx.tenantId },
        data: { status: ImportJobStatus.APPLIED, appliedAt: new Date() },
      });
    },
    { timeout: 120_000 },
  );
  ctx.log(`legacy open items: ${items.length} items, snapshot as of ${asOf}`);
}
