import { loadLineTaxContext } from './line-tax-rate.js';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CostBearer, InvoiceStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { findWorkshopOrderForDraftInvoice } from './invoice-creation.helpers.js';
import {
  isSplitInvoicingEnabled,
  previewCostBearerTotals,
} from './invoice-split-creation.helpers.js';
import { formatCustomerName } from '../agent-proposal/agent-proposal-order-summary.js';
import { orderPayerOf } from './payer/order-payer.js';
import { countWarrantyLinesWithoutClaim } from './invoice-claim-links.js';
import { findRecallTasksWithoutPayer } from './recall-billing.helpers.js';
import { loadShopSuppliesSettings } from './shop-supplies.helpers.js';
import type {
  OrderCostBearerGroupDto,
  OrderCostBearerSummaryDto,
} from './dto/order-cost-bearer-summary.dto.js';

type Preview = Awaited<ReturnType<typeof previewCostBearerTotals>>;
type PlannedGroup = Pick<
  Preview['groups'][number],
  'costBearer' | 'payerMissing'
> &
  Partial<Pick<Preview['groups'][number], 'payerCustomerId'>> & {
    totals: Pick<
      Preview['groups'][number]['totals'],
      'totalNet' | 'totalTax' | 'totalGross'
    >;
  };

const BEARER_ORDER: CostBearer[] = [
  CostBearer.CUSTOMER,
  CostBearer.WARRANTY,
  CostBearer.GOODWILL,
];

type InvoiceRow = {
  status: InvoiceStatus;
  billing_round?: number;
  fully_credited_at?: Date | null;
  cost_bearer: CostBearer;
  total_net: Prisma.Decimal;
  total_tax: Prisma.Decimal;
  total_gross: Prisma.Decimal;
  customer_id?: string;
};

/** Names by customer id; `customerId` is who pays the customer side. */
type PayerNames = { byId: Map<string, string>; customerId: string | null };

/** The customer side has one payer, the order's; other bearers take theirs from the plan and the invoices. */
function payerNamesOf(
  bearer: CostBearer,
  open: PlannedGroup[],
  own: InvoiceRow[],
  payers: PayerNames,
): string[] {
  const ids =
    bearer === CostBearer.CUSTOMER
      ? [payers.customerId]
      : [
          ...own
            .filter((invoice) => invoice.status !== InvoiceStatus.CANCELLED)
            .map((invoice) => invoice.customer_id),
          ...open.map((group) => group.payerCustomerId),
        ];
  return [...new Set(ids.flatMap((id) => payers.byId.get(id ?? '') ?? []))];
}

async function loadPayerNames(
  tx: Prisma.TransactionClient,
  tenantId: string,
  order: Parameters<typeof orderPayerOf>[0],
  ids: Array<string | null | undefined>,
): Promise<PayerNames> {
  const customerId = orderPayerOf(order).customerId;
  const rows = await tx.customer.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: [customerId, ...ids].flatMap((id) => id ?? []) },
    },
    select: {
      id: true,
      type: true,
      company_name: true,
      first_name: true,
      last_name: true,
    },
  });
  const byId = new Map(
    rows.map((row) => [row.id, formatCustomerName(row) ?? row.id]),
  );
  return { byId, customerId: customerId ?? null };
}

function sumMoney(values: Prisma.Decimal[]): string {
  return values
    .reduce((sum, value) => sum.add(value), new Prisma.Decimal(0))
    .toFixed(2);
}

/**
 * AUT-4049: a fully credited invoice no longer counts, nor does one an earlier billing round issued.
 * Its drafts stay pending.
 */
function countsNow(invoice: InvoiceRow, billingRound: number): boolean {
  if (invoice.fully_credited_at) return false;
  return (
    invoice.status === InvoiceStatus.DRAFT ||
    (invoice.billing_round ?? 0) === billingRound
  );
}

/**
 * A bearer's live invoices (cancelled ones are not counted) plus the preview of what has no invoice yet:
 * the preview holds only lines a new draft would bill.
 */
export function buildCostBearerGroups(
  preview: PlannedGroup[],
  invoices: InvoiceRow[],
  billingRound = 0,
  payers: PayerNames = { byId: new Map(), customerId: null },
): OrderCostBearerGroupDto[] {
  const counting = invoices.filter((i) => countsNow(i, billingRound));
  return BEARER_ORDER.flatMap((bearer) => {
    const open = preview.filter((group) => group.costBearer === bearer);
    const own = counting.filter((invoice) => invoice.cost_bearer === bearer);
    if (open.length === 0 && own.length === 0) return [];
    const amounts = [
      ...own.filter((i) => i.status !== InvoiceStatus.CANCELLED),
      ...open.map(({ totals }) => ({
        total_net: new Prisma.Decimal(totals.totalNet),
        total_tax: new Prisma.Decimal(totals.totalTax),
        total_gross: new Prisma.Decimal(totals.totalGross),
      })),
    ];
    return [
      {
        cost_bearer: bearer,
        total_net: sumMoney(amounts.map((a) => a.total_net)),
        total_tax: sumMoney(amounts.map((a) => a.total_tax)),
        total_gross: sumMoney(amounts.map((a) => a.total_gross)),
        payer_missing: open.some((group) => group.payerMissing),
        payer_names: payerNamesOf(bearer, open, own, payers),
      },
    ];
  });
}

/** AUT-4047: who pays what on a workshop order, and with which invoice. */
@Injectable()
export class OrderCostBearerSummaryService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  async getSummary(orderId: string): Promise<OrderCostBearerSummaryDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    return this.prisma.$transaction(async (tx) => {
      const scope = await tx.workshopOrder.findFirst({
        where: {
          id: orderId,
          tenant_id: tenantId,
          site_id: { in: authorizedSiteIds },
        },
        select: { site_id: true },
      });
      const order = scope?.site_id
        ? await findWorkshopOrderForDraftInvoice(
            tx,
            tenantId,
            scope.site_id,
            orderId,
          )
        : null;
      if (!order?.site_id) {
        throw new NotFoundException(`Workshop order ${orderId} not found`);
      }
      const invoices = await tx.invoice.findMany({
        where: { tenant_id: tenantId, workshop_order_id: orderId },
        select: {
          status: true,
          cost_bearer: true,
          total_net: true,
          total_tax: true,
          total_gross: true,
          billing_round: true,
          fully_credited_at: true,
          customer_id: true,
        },
      });
      const splitInvoicing = await isSplitInvoicingEnabled(tx, tenantId);
      // Without split invoicing there is one invoice for everything: nothing to plan per bearer.
      const preview: Preview = splitInvoicing
        ? await previewCostBearerTotals(tx, {
            order,
            tenantId,
            orderSiteId: order.site_id,
            shopSupplies: await loadShopSuppliesSettings(
              tx,
              tenantId,
              order.site_id,
            ),
            tax: await loadLineTaxContext(tx, tenantId, order.site_id),
          })
        : { groups: [], internal: null };
      const payers = await loadPayerNames(tx, tenantId, order, [
        ...preview.groups.map((group) => group.payerCustomerId),
        ...invoices.map((invoice) => invoice.customer_id),
      ]);
      const groups = buildCostBearerGroups(
        preview.groups,
        invoices,
        order.billing_round,
        payers,
      );
      return {
        split_invoicing: splitInvoicing,
        groups,
        internal_net: preview.internal?.totalNet ?? null,
        warranty_lines_without_claim: await countWarrantyLinesWithoutClaim(
          tx,
          tenantId,
          order,
        ),
        recall_tasks_without_payer: splitInvoicing
          ? await findRecallTasksWithoutPayer(tx, tenantId, order)
          : [],
      };
    });
  }
}
