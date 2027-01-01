import {
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CostBearer,
  InvoiceStatus,
  Prisma,
  RksvMode,
  WorkshopOrderStatus,
} from '@prisma/client';
import { RegisterPaymentOptionsService } from '../../cash-register/payment/register-payment-options.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import {
  hasBlockException,
  loadOrderBlockExceptions,
} from '../../customer/customer-block-exception.helpers.js';
import { isCustomerBlockedForAction } from '../../customer/customer-block.helpers.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { INVOICE_ITEM_LINE_ORDER } from '../../sales/helpers/document-line-order.js';
import { assertEstimateApprovedOrAcknowledged } from '../../workshop/workshop-estimate-approval-gate.js';
import { invoicesOfCurrentRound } from '../invoice-billing-rounds.helpers.js';
import {
  assertOrderInvoiceable,
  draftLineInputsFromOrder,
  findWorkshopOrderForDraftInvoice,
  type WorkshopOrderForDraftInvoice,
} from '../invoice-creation.helpers.js';
import { takeOverFromCredited } from '../invoice-credited-source.helpers.js';
import type { DiscountTakeover } from '../invoice-discount-takeover.js';
import { assertDraftMatchesOrder } from '../invoice-draft-staleness.helpers.js';
import { assertInvoicePayerMatchesOrder } from '../invoice-issue.helpers.js';
import { missingPayerReferences } from '../invoice-payer-reference.helpers.js';
import {
  isSplitInvoicingEnabled,
  previewCostBearerTotals,
} from '../invoice-split-creation.helpers.js';
import { loadLineTaxContext, withLineTaxRates } from '../line-tax-rate.js';
import { collectCustomerMissingFields } from '../invoice-snapshot-v2.helpers.js';
import { orderPayerRecordOf } from '../payer/order-payer.js';
import { loadShopSuppliesSettings } from '../shop-supplies.helpers.js';
import {
  checkoutInvoiceSelect,
  checkoutPaymentWay,
  checkoutRegisters,
  issuedMoney,
  payerName,
  sumAmounts,
  upcomingAmounts,
} from './checkout-preview.helpers.js';
import type {
  WorkshopCheckoutBlocker,
  WorkshopOrderCheckoutDto,
} from './workshop-order-checkout.dto.js';

const ZERO = new Prisma.Decimal(0);

/** The refusals of creating a draft that the dialog tells beforehand. */
const REFUSAL_BLOCKERS: Record<string, WorkshopCheckoutBlocker> = {
  WORKSHOP_ORDER_PARTS_INCOMPLETE: 'PARTS_INCOMPLETE',
  WORKSHOP_ESTIMATE_NOT_APPROVED: 'ESTIMATE_NOT_APPROVED',
  WORKSHOP_ESTIMATE_EXTRA_WORK_UNCONFIRMED: 'EXTRA_WORK_UNCONFIRMED',
};

/** The refusals of issuing an existing draft (AUT-2422). */
const DRAFT_BLOCKERS: Record<string, WorkshopCheckoutBlocker> = {
  INVOICE_BILL_TO_CHANGED: 'BILL_TO_CHANGED',
  INVOICE_DRAFT_PAYER_CHANGED: 'BILL_TO_CHANGED',
  INVOICE_DRAFT_STALE: 'DRAFT_STALE',
  INVOICE_DRAFT_COST_BEARER_MISSING: 'DRAFT_BEARER_MISSING',
  COST_BEARER_PAYER_MISSING: 'PAYER_MISSING',
};

const NOTHING_TO_BILL = [
  'WORKSHOP_ORDER_NO_BILLABLE_LINES',
  'WORKSHOP_ORDER_NOTHING_NEW_TO_BILL',
];

function errorCodeOf(error: unknown): string | null {
  if (!(error instanceof HttpException)) return null;
  const body = error.getResponse() as { code?: string };
  return body.code ?? null;
}

type Planned = {
  /** Gross of the customer invoice still to be created; null: none. */
  customerGross: Prisma.Decimal | null;
  others: Array<{ costBearer: CostBearer; gross: Prisma.Decimal }>;
  payerMissing: boolean;
  /** AUT-4829: of the customer invoice still to be created. */
  discountTakeover?: DiscountTakeover;
};

function hasSomethingToCreate(planned: Planned): boolean {
  return planned.customerGross !== null || planned.others.length > 0;
}

/** An invoice over nothing asks for no customer data (AUT-4738). */
function customerDataBlocker(
  payer: Parameters<typeof collectCustomerMissingFields>[0],
  gross: Prisma.Decimal,
): WorkshopCheckoutBlocker | null {
  const incomplete = collectCustomerMissingFields(payer).length > 0;
  return gross.greaterThan(0) && incomplete ? 'CUSTOMER_DATA_INCOMPLETE' : null;
}

function invoiceSummary(
  invoice: {
    id: string;
    invoice_number: string | null;
    status: InvoiceStatus;
  } | null,
) {
  if (!invoice) return null;
  const { id, invoice_number: number, status } = invoice;
  return { id, number, status };
}

/** The customer's invoice exists: the confirmation creates no further draft. */
const NOTHING_PLANNED: Planned = {
  customerGross: null,
  others: [],
  payerMissing: false,
};

/** AUT-4738: what "Abrechnen und kassieren" on a workshop order would do. Read only. */
@Injectable()
export class WorkshopOrderCheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly registerOptions: RegisterPaymentOptionsService,
  ) {}

  async preview(orderId: string): Promise<WorkshopOrderCheckoutDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const { siteId, rksvMode, order } = await this.load(tenantId, orderId);

    const invoice = await this.customerInvoice(tenantId, order);
    const planned = invoice
      ? NOTHING_PLANNED
      : await this.planned(tenantId, siteId, order);
    const { payer, issued, money } = await this.customerSide(
      tenantId,
      order,
      invoice,
      planned,
    );
    const { way, registers, registerBlocker } = await this.paymentOptions(
      tenantId,
      siteId,
      rksvMode,
      money.amountToPay,
    );
    const createsDrafts = !invoice && hasSomethingToCreate(planned);
    const billsCustomer =
      !issued && (!!invoice || planned.customerGross !== null);
    const blockers = [
      ...(await this.blockers(tenantId, order, {
        createsDrafts,
        billsCustomer,
      })),
      await this.draftBlocker(tenantId, order, invoice),
      billsCustomer ? customerDataBlocker(payer, money.gross) : null,
      planned.payerMissing ? ('PAYER_MISSING' as const) : null,
      billsCustomer ? money.blocker : null,
      registerBlocker,
    ].filter((blocker): blocker is WorkshopCheckoutBlocker => !!blocker);

    return {
      siteId,
      recipientName: payerName(payer),
      recipientEmail: payer.email,
      gross: money.gross.toFixed(2),
      downPayments: money.downPayments.toFixed(2),
      amountToPay: money.amountToPay.toFixed(2),
      paymentWay: way,
      registers,
      blockers,
      invoice: invoiceSummary(invoice),
      createsDrafts,
      openDrafts: await this.openDrafts(tenantId, orderId, planned.others),
      ...(planned.discountTakeover
        ? { discountTakeover: planned.discountTakeover }
        : {}),
    };
  }

  /** The order at a site of this member, or 404. */
  private async load(tenantId: string, orderId: string) {
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const scope = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: { in: siteIds } },
      select: {
        site_id: true,
        site: { select: { legal_entity: { select: { rksv_mode: true } } } },
      },
    });
    const order = scope?.site_id
      ? await this.prisma.$transaction((tx) =>
          findWorkshopOrderForDraftInvoice(
            tx,
            tenantId,
            scope.site_id!,
            orderId,
          ),
        )
      : null;
    if (!order) throw new NotFoundException('Workshop order not found');
    // Stock preparation has no customer: nothing to invoice or to take.
    if (!orderPayerRecordOf(order)) {
      throw new ConflictException({
        code: 'WORKSHOP_CHECKOUT_NO_CUSTOMER',
        message: 'The workshop order has no customer to invoice.',
      });
    }
    return {
      siteId: scope!.site_id!,
      rksvMode: scope!.site!.legal_entity.rksv_mode,
      order,
    };
  }

  /** The customer's invoice of the current billing round, if there is one. */
  private async customerInvoice(
    tenantId: string,
    order: WorkshopOrderForDraftInvoice,
  ) {
    const existing = invoicesOfCurrentRound(order).find(
      (invoice) =>
        (invoice.cost_bearer ?? CostBearer.CUSTOMER) === CostBearer.CUSTOMER,
    );
    if (!existing) return null;
    return this.prisma.invoice.findFirst({
      where: { id: existing.id, tenant_id: tenantId },
      select: checkoutInvoiceSelect(tenantId),
    });
  }

  /** Who pays and how much: what the issued invoice says, or what issuing would ask for. */
  private async customerSide(
    tenantId: string,
    order: WorkshopOrderForDraftInvoice,
    invoice: Awaited<
      ReturnType<WorkshopOrderCheckoutService['customerInvoice']>
    >,
    planned: Planned,
  ) {
    const payer = invoice?.customer ?? orderPayerRecordOf(order)!;
    if (invoice && invoice.status !== InvoiceStatus.DRAFT) {
      const money = { ...issuedMoney(invoice), blocker: null };
      return { payer, issued: true, money };
    }
    const money = await upcomingAmounts(this.prisma, {
      tenantId,
      source: { workshop_order_id: order.id },
      payerId: payer.id,
      gross: invoice?.total_gross ?? planned.customerGross ?? ZERO,
    });
    return { payer, issued: false, money };
  }

  /** How the company takes money at this site; nothing to take needs no register. */
  private async paymentOptions(
    tenantId: string,
    siteId: string,
    mode: RksvMode,
    amountToPay: Prisma.Decimal,
  ) {
    const way = await checkoutPaymentWay(this.prisma, {
      tenantId,
      siteId,
      mode,
    });
    const { registers, blocker } = await checkoutRegisters(
      this.registerOptions,
      tenantId,
      siteId,
      amountToPay.isZero() ? null : way,
    );
    return { way, registers, registerBlocker: blocker };
  }

  /** Would issuing the customer's draft be refused? Asked with the checks of issuing, writes nothing. */
  private async draftBlocker(
    tenantId: string,
    order: WorkshopOrderForDraftInvoice,
    invoice: { id: string; status: InvoiceStatus } | null,
  ): Promise<WorkshopCheckoutBlocker | null> {
    if (invoice?.status !== InvoiceStatus.DRAFT) return null;
    try {
      await this.prisma.$transaction(async (tx) => {
        const draft = await tx.invoice.findFirstOrThrow({
          where: { id: invoice.id, tenant_id: tenantId },
          include: {
            items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
            workshop_order: true,
          },
        });
        assertInvoicePayerMatchesOrder(draft);
        await assertDraftMatchesOrder(tx, tenantId, draft, order);
      });
      return null;
    } catch (error) {
      const blocker = DRAFT_BLOCKERS[errorCodeOf(error) ?? ''];
      if (!blocker) throw error;
      return blocker;
    }
  }

  private async blockers(
    tenantId: string,
    order: WorkshopOrderForDraftInvoice,
    step: { createsDrafts: boolean; billsCustomer: boolean },
  ): Promise<WorkshopCheckoutBlocker[]> {
    if (!step.createsDrafts && !step.billsCustomer) return [];
    return [
      ...(await this.orderBlockers(tenantId, order, step.createsDrafts)),
      ...(step.billsCustomer
        ? await this.customerBlockers(tenantId, order)
        : []),
    ];
  }

  /** The invoices a draft call would still create, priced like the drafts. */
  private async planned(
    tenantId: string,
    siteId: string,
    order: WorkshopOrderForDraftInvoice,
  ): Promise<Planned> {
    return this.prisma.$transaction(async (tx) => {
      const split = await isSplitInvoicingEnabled(tx, tenantId);
      const shopSupplies = await loadShopSuppliesSettings(tx, tenantId, siteId);
      const tax = await loadLineTaxContext(tx, tenantId, siteId);
      if (!split) {
        try {
          const lines = draftLineInputsFromOrder(order, shopSupplies);
          const { totals, discountTakeover } = takeOverFromCredited({
            order,
            bearer: CostBearer.CUSTOMER,
            lines: withLineTaxRates(lines, tax),
            groups: [],
          });
          return {
            customerGross: new Prisma.Decimal(totals.totalGross),
            others: [],
            payerMissing: false,
            discountTakeover,
          };
        } catch (error) {
          if (!NOTHING_TO_BILL.includes(errorCodeOf(error) ?? '')) throw error;
          return { customerGross: null, others: [], payerMissing: false };
        }
      }
      const { groups } = await previewCostBearerTotals(tx, {
        order,
        tenantId,
        orderSiteId: siteId,
        shopSupplies,
        tax,
      });
      const customer = groups.filter(
        (group) => group.costBearer === CostBearer.CUSTOMER,
      );
      return {
        customerGross: customer.length
          ? sumAmounts(
              customer.map(
                (group) => new Prisma.Decimal(group.totals.totalGross),
              ),
            )
          : null,
        others: groups
          .filter((group) => group.costBearer !== CostBearer.CUSTOMER)
          .map((group) => ({
            costBearer: group.costBearer,
            gross: new Prisma.Decimal(group.totals.totalGross),
          })),
        payerMissing: groups.some((group) => group.payerMissing),
        discountTakeover: customer[0]?.discountTakeover,
      };
    });
  }

  /** Open parts and unapproved work, asked the same way as creating the draft asks. */
  private async orderBlockers(
    tenantId: string,
    order: WorkshopOrderForDraftInvoice,
    createsDrafts: boolean,
  ): Promise<WorkshopCheckoutBlocker[]> {
    if (order.status !== WorkshopOrderStatus.COMPLETED) return [];
    const checks: Array<() => unknown> = [
      () =>
        createsDrafts &&
        assertOrderInvoiceable(order, { splitInvoicing: true }),
      // No reason is passed: nothing is written.
      () =>
        this.prisma.$transaction((tx) =>
          assertEstimateApprovedOrAcknowledged(tx, {
            tenantId,
            orderId: order.id,
          }),
        ),
    ];
    const blockers: WorkshopCheckoutBlocker[] = [];
    for (const check of checks) {
      try {
        await check();
      } catch (error) {
        const blocker = REFUSAL_BLOCKERS[errorCodeOf(error) ?? ''];
        if (!blocker) throw error;
        blockers.push(blocker);
      }
    }
    return blockers;
  }

  /** The customer's block and the numbers the payer asks for. */
  private async customerBlockers(
    tenantId: string,
    order: WorkshopOrderForDraftInvoice,
  ): Promise<WorkshopCheckoutBlocker[]> {
    const payer = orderPayerRecordOf(order)!;
    const blocked =
      isCustomerBlockedForAction(payer.block_level, 'INVOICING') &&
      !hasBlockException(
        await loadOrderBlockExceptions(this.prisma, tenantId, order.id),
        payer,
      );
    const missing = missingPayerReferences({
      workshop_order: order,
      customer: payer,
    });
    return [
      blocked ? ('CUSTOMER_BLOCKED' as const) : null,
      missing?.missingOrderNumber ? ('ORDER_NUMBER_MISSING' as const) : null,
      missing?.missingApproval ? ('APPROVAL_MISSING' as const) : null,
    ].filter((blocker) => blocker !== null);
  }

  /** Drafts of others that exist already, plus those a draft call would add. */
  private async openDrafts(
    tenantId: string,
    orderId: string,
    planned: Planned['others'],
  ) {
    const drafts = await this.prisma.invoice.findMany({
      where: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        status: InvoiceStatus.DRAFT,
        cost_bearer: { not: CostBearer.CUSTOMER },
      },
      select: { cost_bearer: true, total_gross: true },
    });
    const all = [
      ...drafts.map((draft) => ({
        costBearer: draft.cost_bearer,
        gross: draft.total_gross,
      })),
      ...planned,
    ];
    return [CostBearer.WARRANTY, CostBearer.GOODWILL].flatMap((costBearer) => {
      const own = all.filter((row) => row.costBearer === costBearer);
      return own.length
        ? [
            {
              costBearer,
              gross: sumAmounts(own.map((row) => row.gross)).toFixed(2),
            },
          ]
        : [];
    });
  }
}
