import {
  InvoiceStatus,
  InvoiceTaxMode,
  Prisma,
  StockAdjustmentReason,
  TransactionType,
} from '@prisma/client';
import {
  DEFAULT_AT_PROFILE_CODE,
  DEFAULT_RZL_FORMAT_VERSION,
} from '../../finance/accounting-profile/accounting-profile.codes.js';
import { enableLegacyMigrationPurgeFlag } from '../fixtures/legacy-migration-purge-flag.js';
import { InventoryItemMutationsService } from '../../inventory/inventory-item-mutations.service.js';
import { SalesOrderService } from '../../sales/sales-order/sales-order.service.js';
import { SalesService } from '../../sales/sales.service.js';
import {
  retryExpiredTransaction as retry,
  service,
  type UiAuditSeedContext,
} from './ui-audit-context.js';
import { viennaDate, viennaDateTime } from './ui-audit-dates.js';
import type { UiAuditMasterData } from './ui-audit-master-data.js';
import { ensureLegalEntityFinanceSettings } from '../../finance/legal-entity-finance-settings.helpers.js';

/**
 * AUT-1312: `prisma db seed` gives the Austrian legal entity the DATEV (DE) profile, disabled and
 * without a Steuercode setup, so every document is blocked with "export outside DE". The demo
 * entity gets an enabled RZL profile instead. `ui-audit:up` starts core-api with the RZL release
 * flag (ACCOUNTING_EXPORT_RZL_SERIALIZER_ENABLED), so preview and create work locally.
 */
export const UI_AUDIT_RZL_PROFILE = {
  profile_code: DEFAULT_AT_PROFILE_CODE,
  format_version: DEFAULT_RZL_FORMAT_VERSION,
  chart: 'UGB',
  account_length: 4,
  default_debtor_account: '2000',
  is_enabled: true,
  serializer_params: {
    stockAdjustmentAccount: '3200',
    stockAdjustmentStockAccount: '1100',
    rzl: {
      firmNumber: 'UIA-4711',
      costCenterLength: null,
      steuercodes: { vat20: '20', vat13: '13', vat10: '10' },
    },
  },
} as const;

/** Documents blocked on purpose, one reason each. Invoices are `UIA-AEX-` sales orders. */
export type UiAuditBlockedCase = 'CANCELLED' | 'MARGIN_SCHEME' | 'NO_MAPPING';

export const UI_AUDIT_BLOCKED_CASES: {
  key: string;
  blocked: UiAuditBlockedCase;
  description: string;
  unit_price: number;
}[] = [
  {
    key: 'UIA-AEX-01',
    blocked: 'CANCELLED',
    description: 'Zubehör (storniert)',
    unit_price: 120,
  },
  {
    key: 'UIA-AEX-02',
    blocked: 'MARGIN_SCHEME',
    description: 'Gebrauchtteil (Differenzbesteuerung)',
    unit_price: 340,
  },
  {
    key: 'UIA-AEX-03',
    blocked: 'NO_MAPPING',
    description: 'Sonderleistung ohne Kontozuordnung',
    unit_price: 95,
  },
];

const ADJUSTMENT_MARKER = 'UIA-AEX stock adjustment';

const UI_AUDIT_STOCK_ADJUSTMENTS = [
  { reason: StockAdjustmentReason.SHRINKAGE, label: 'this month' },
  { reason: StockAdjustmentReason.BREAKAGE, label: 'last month' },
] as const;

/** Last day of the calendar month before the Vienna day of `now`, as `YYYY-MM-DD`. */
export function previousMonthEnd(now = new Date()): string {
  const today = viennaDate(0, now);
  return new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, 0))
    .toISOString()
    .slice(0, 10);
}

/** `snapshot` JSON of an invoice with the frozen line allocations removed. */
export function withoutFrozenAllocations(snapshot: unknown): unknown {
  if (typeof snapshot !== 'object' || snapshot === null) return snapshot;
  const record = snapshot as { items?: unknown };
  if (!Array.isArray(record.items)) return snapshot;
  return {
    ...record,
    items: (record.items as unknown[]).map((item) => {
      if (typeof item !== 'object' || item === null) return item;
      const line: Record<string, unknown> = { ...item };
      delete line.accounting_allocation;
      return line;
    }),
  };
}

/**
 * Runs before any invoice is issued, so the frozen allocations of all demo invoices come from the
 * RZL profile (debtor account 2000, AT country). The mapping rules from `prisma db seed` stay.
 */
export async function seedUiAuditAccountingProfile(
  ctx: UiAuditSeedContext,
): Promise<void> {
  const site = await ctx.prisma.site.findFirst({
    where: { tenant_id: ctx.tenantId, id: ctx.sites.main },
    select: { legal_entity_id: true },
  });
  const profile = site
    ? await ctx.prisma.legalEntityAccountingProfile.findFirst({
        where: {
          tenant_id: ctx.tenantId,
          legal_entity_id: site.legal_entity_id,
        },
        select: { id: true },
      })
    : null;
  if (!profile) {
    ctx.log('accounting export: no accounting profile, step skipped');
    return;
  }
  await ctx.prisma.legalEntityAccountingProfile.updateMany({
    where: { id: profile.id, tenant_id: ctx.tenantId },
    data: UI_AUDIT_RZL_PROFILE,
  });
  ctx.log('accounting export: RZL profile enabled');
}

/**
 * Adds the blocked invoices, two stock adjustments (this month and the last day of last month)
 * and the period lock. Idempotent: fixed `UIA-AEX-` keys, and the lock is only set when empty.
 * Runs last, after every document of the demo exists.
 */
export async function seedUiAuditAccountingExport(
  ctx: UiAuditSeedContext,
  master: { customers: Pick<UiAuditMasterData['customers'], 'huber'> },
): Promise<void> {
  let created = 0;
  for (const spec of UI_AUDIT_BLOCKED_CASES) {
    const existing = await ctx.prisma.salesOrder.findFirst({
      where: {
        tenant_id: ctx.tenantId,
        site_id: ctx.sites.main,
        notes: { startsWith: spec.key },
      },
      select: { id: true },
    });
    if (existing) continue;
    const invoiceId = await createIssuedInvoice(ctx, master, spec);
    await applyBlockedCase(ctx, invoiceId, spec.blocked);
    created += 1;
  }
  const adjustments = await seedStockAdjustments(ctx);
  const locked = await seedPeriodLock(ctx);
  ctx.log(
    `accounting export: ${created} blocked invoices, ${adjustments} stock adjustments, period lock ${locked ? 'set' : 'kept'}`,
  );
}

async function createIssuedInvoice(
  ctx: UiAuditSeedContext,
  master: { customers: Pick<UiAuditMasterData['customers'], 'huber'> },
  spec: (typeof UI_AUDIT_BLOCKED_CASES)[number],
): Promise<string> {
  const orders = service(ctx, SalesOrderService);
  const order = await retry(() =>
    orders.create({
      customer_id: master.customers.huber,
      notes: `${spec.key} · UI-Audit-Demo`,
      items: [
        {
          description: spec.description,
          quantity: 1,
          unit_price: spec.unit_price,
          tax_rate: 20,
        },
      ],
    }),
  );
  for (const status of ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'] as const) {
    await retry(() => orders.update(order.id, { status }));
  }
  const draft = await retry(() => orders.createInvoiceFromOrder(order.id));
  await service(ctx, SalesService).finalize(draft.id);
  return draft.id;
}

/** The services cannot produce these states, so the demo writes them onto the issued invoice. */
async function applyBlockedCase(
  ctx: UiAuditSeedContext,
  invoiceId: string,
  blocked: UiAuditBlockedCase,
): Promise<void> {
  const where = { id: invoiceId, tenant_id: ctx.tenantId };
  if (blocked === 'CANCELLED') {
    await ctx.prisma.invoice.updateMany({
      where,
      data: { status: InvoiceStatus.CANCELLED },
    });
    return;
  }
  const invoice = await ctx.prisma.invoice.findFirst({
    where,
    select: { snapshot: true },
  });
  if (!invoice?.snapshot) return;
  if (blocked === 'MARGIN_SCHEME') {
    await ctx.prisma.invoice.updateMany({
      where,
      data: {
        snapshot: {
          ...(invoice.snapshot as Prisma.JsonObject),
          tax_mode: 'MARGIN_SCHEME',
        },
        tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
      },
    });
    return;
  }
  await ctx.prisma.invoiceItem.updateMany({
    where: { tenant_id: ctx.tenantId, invoice_id: invoiceId },
    data: { accounting_snapshot: Prisma.DbNull },
  });
  await ctx.prisma.invoice.updateMany({
    where,
    data: {
      snapshot: withoutFrozenAllocations(invoice.snapshot) as Prisma.JsonObject,
    },
  });
}

async function seedStockAdjustments(ctx: UiAuditSeedContext): Promise<number> {
  const location = await ctx.prisma.storageLocation.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      site_id: ctx.sites.main,
      code: 'WH-VIE-01-A01',
    },
    select: { id: true },
  });
  const item = await ctx.prisma.catalogItem.findFirst({
    where: { tenant_id: ctx.tenantId, sku: 'OF-1007-MAH' },
    select: { id: true },
  });
  if (!location || !item) {
    ctx.log(
      'accounting export: bin WH-VIE-01-A01 or item missing, no adjustments',
    );
    return 0;
  }
  const mutations = service(ctx, InventoryItemMutationsService);
  let created = 0;
  // Each adjustment is checked on its own marker, so a partial run recovers on the next one.
  for (const spec of UI_AUDIT_STOCK_ADJUSTMENTS) {
    const note = `${ADJUSTMENT_MARKER} (${spec.label})`;
    const existing = await ctx.prisma.inventoryTransaction.count({
      where: {
        tenant_id: ctx.tenantId,
        site_id: ctx.sites.main,
        type: TransactionType.ADJUSTMENT,
        note,
      },
    });
    if (existing > 0) continue;
    await retry(() =>
      mutations.adjustStock(item.id, {
        locationId: location.id,
        quantity: -1,
        reason: spec.reason,
        note,
        unitCost: 18.5,
        overrideReason: 'UI-Audit-Demo',
      }),
    );
    created += 1;
  }
  await backdateLastMonthAdjustment(ctx);
  return created;
}

/**
 * The ledger is immutable. The documented purge flag lets a trigger-checked UPDATE change only
 * `createdAt`, so the last-month adjustment can move to the last day of last month and the closed
 * period holds a stock adjustment too.
 */
async function backdateLastMonthAdjustment(
  ctx: UiAuditSeedContext,
): Promise<void> {
  const createdAt = new Date(`${previousMonthEnd()}T12:00:00.000Z`);
  await ctx.prisma.$transaction(async (tx) => {
    await enableLegacyMigrationPurgeFlag(tx);
    await tx.inventoryTransaction.updateMany({
      where: {
        tenant_id: ctx.tenantId,
        site_id: ctx.sites.main,
        type: TransactionType.ADJUSTMENT,
        note: `${ADJUSTMENT_MARKER} (last month)`,
        // Only a row still in this month moves; a re-run in a later month leaves it in its period.
        // The month starts at midnight in Vienna, before it does in UTC.
        createdAt: {
          gte: viennaDateTime(1 - Number(viennaDate(0).slice(8)), 0),
        },
      },
      data: { createdAt },
    });
  });
}

/** Closes last month: preview and create work for it, this month stays open. */
async function seedPeriodLock(ctx: UiAuditSeedContext): Promise<boolean> {
  const lockDate = new Date(`${previousMonthEnd()}T00:00:00.000Z`);
  const result = await ctx.prisma.financeSettings.updateMany({
    where: { tenant_id: ctx.tenantId, lock_date: null },
    data: { lock_date: lockDate },
  });
  // The export reads the lock of each legal entity (AUT-2881), so the entities carry it too.
  const entities = await ctx.prisma.legalEntity.findMany({
    where: { tenant_id: ctx.tenantId },
    select: { id: true },
  });
  for (const { id } of entities) {
    await ensureLegalEntityFinanceSettings(ctx.prisma, ctx.tenantId, id);
  }
  await ctx.prisma.legalEntityFinanceSettings.updateMany({
    where: { tenant_id: ctx.tenantId, lock_date: null },
    data: { lock_date: lockDate },
  });
  return result.count > 0;
}
