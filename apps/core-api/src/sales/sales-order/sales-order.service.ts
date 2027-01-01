import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { allocateSalesOrderNumber } from '../helpers/sales-order-number.helpers.js';
import { splitOffMissingQuantities } from '../helpers/sales-order-partial-delivery.helpers.js';
import { CreateSalesOrderDto } from './dto/create-sales-order.dto.js';
import { UpdateSalesOrderDto } from './dto/update-sales-order.dto.js';
import { AuditLogAction, SalesOrderStatus, Prisma } from '@prisma/client';
import { findOrCreateWalkInCustomer } from '../../customer/walk-in-customer.js';
import { smallAmountLimit } from '../../invoices/small-amount-invoice.js';
import { FinanceService } from '../../finance/finance.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import {
  assertActiveTargetSiteMembership,
  assertPersistedSiteId,
  lockSites,
  lockSitesAndAssertActive,
} from '../../site/document-retarget.helpers.js';
import { stripVehicleIdentityResolutionState } from '../../vehicle/vehicle-identity.util.js';
import {
  assertCatalogItemsBelongToTenant,
  assertCustomerBelongsToTenant,
  assertVehicleBelongsToTenant,
} from '../helpers/sales-tenant-validation.helpers.js';
import { DOCUMENT_LINE_ORDER } from '../helpers/document-line-order.js';
import {
  assertNotInvoicedMeanwhile,
  createDraftInvoiceFromOrder,
  lockSalesOrderRow,
  orderAlreadyHasInvoice,
  orderHasNoItems,
} from '../helpers/sales-order-invoice.helpers.js';
import {
  findDefaultSalesOrders,
  findPaginatedSalesOrders,
  isSalesOrderFindManyArgs,
  SALES_ORDER_INVOICE_SELECT,
  SALES_ORDER_LINK_SELECT,
  type PublicSalesOrder,
} from '../helpers/sales-order-query.helpers.js';
import {
  assertDeliveredOrderUnchanged,
  assertSalesOrderStatusTransition,
  formatSalesOrderItem,
  persistSalesOrderUpdate,
  sortItemsByRequest,
  prepareReplacementItems,
  resolveSalesOrderTaxPolicy,
  reconcileSalesOrderItems,
  sumSalesOrderItemTotals,
  assertSalesOrderContentEditable,
  touchesSalesOrderContent,
  vehicleAfterUpdate,
  lockSalesOrderForUpdate,
  writeSalesOrderTotalFromLines,
} from '../helpers/sales-order-update.helpers.js';
import {
  assertSalesOrderNumberEditable,
  nextSalesOrderNumber,
} from '../helpers/sales-order-customer-number.helpers.js';
import { repriceLines } from '../../parts-pricing/reprice-lines.js';
import {
  flagBelowCost,
  LINE_COST_SELECT,
  toFlaggedLines,
} from '../helpers/sales-order-below-cost.js';
import { showPartsDiscount } from '../../parts-pricing/parts-pricing.load.js';
import { repriceOrderLines } from '../helpers/sales-order-reprice.helpers.js';
import {
  assertNotSalesQuote,
  parseSalesQuoteValidity,
  salesQuoteNotOpen,
} from '../helpers/sales-quote.helpers.js';
import { assertSalesOrderNotStale } from '../helpers/sales-order-stale.helpers.js';
import { mapNestedCatalogItemsForHttp } from '../../inventory/catalog-item-response.mapper.js';
import { SalesPickService } from './sales-pick.service.js';
import { openPickQuantity } from './sales-pick.helpers.js';
import {
  assertNotDelivered,
  orderIsCancelled,
} from '../helpers/sales-order-cancel.helpers.js';
import { isHandoverOffered } from '../delivery/sales-delivery-eligibility.js';
import {
  proposeSalesCoreCharges,
  syncSalesCoreLines,
} from '../helpers/sales-core-lines.js';
import { resolveInvoiceTaxCountry } from '../helpers/invoice-item-validation.helpers.js';
import {
  SALES_DELIVERY_DETAIL_SELECT,
  toSalesDeliveryDetail,
} from '../delivery/sales-delivery-response.js';
import {
  lockOrderForStock,
  releaseOrderReservations,
  reservedQuantitiesByItem,
  syncOrderReservations,
} from '../helpers/sales-order-reservation.helpers.js';
import { AuditService } from '../../audit/audit.service.js';
import { assertSalesOrderCreditAcknowledged } from '../../customer/credit-limit/credit-limit-check.js';
import { findActorUserId } from '../../workshop/workshop-estimate-scope.js';
import {
  nextSalesOrderPayer,
  resolveSalesOrderPayer,
} from '../helpers/sales-order-payer.helpers.js';
import { orderPayerOf } from '../../invoices/payer/order-payer.js';
import { checkPayerBlock } from '../../workshop/workshop-payer-block.helpers.js';
import { assertSalesOrderCustomerAllowed } from '../helpers/sales-order-customer-block.helpers.js';
import {
  DownPaymentCancellationService,
  type DownPaymentResolution,
} from '../../credit-notes/down-payment-cancellation.service.js';
import { withSalesOrderSearch } from './sales-order-search-where.js';
import { loanerFeeGrossUnitPrices } from '../helpers/sales-order-loaner-fee.helpers.js';

/** Optional on purpose: an idempotent replay returns the stored order without it. */
function priceChangedFlag(changed: boolean): { price_changed?: boolean } {
  return { price_changed: changed };
}

/** AUT-3370: a validity date makes the new order a quote. */
function newQuoteFields(validUntil: string | undefined) {
  return validUntil
    ? {
        status: SalesOrderStatus.QUOTE,
        quote_valid_until: parseSalesQuoteValidity(validUntil),
      }
    : { status: SalesOrderStatus.DRAFT };
}

/** Only an open quote has a validity that can be moved. */
function changedQuoteValidity(
  order: { status: SalesOrderStatus },
  dto: UpdateSalesOrderDto,
) {
  if (!dto.quote_valid_until) return undefined;
  if (order.status !== SalesOrderStatus.QUOTE) throw salesQuoteNotOpen();
  return parseSalesQuoteValidity(dto.quote_valid_until);
}

/** A new quote whose lines were removed again is discarded like an empty draft (AUT-3370). */
const DELETABLE_SALES_ORDER_STATUSES: SalesOrderStatus[] = [
  SalesOrderStatus.DRAFT,
  SalesOrderStatus.QUOTE,
];

@Injectable()
export class SalesOrderService {
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(FinanceService) private financeService: FinanceService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(SalesPickService) private readonly salesPicks: SalesPickService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(DownPaymentCancellationService)
    private readonly downPayments: DownPaymentCancellationService,
  ) {}

  private assertCustomerMayOrder(
    tenantId: string,
    customerId: string,
    dto: CreateSalesOrderDto | UpdateSalesOrderDto,
    auditAction?: AuditLogAction,
  ) {
    return assertSalesOrderCustomerAllowed(
      {
        prisma: this.prisma,
        tenantContext: this.tenantContext,
        auditService: this.auditService,
      },
      tenantId,
      customerId,
      dto,
      auditAction,
    );
  }

  /** Moving an order to another customer is a new order for that customer. */
  private assertCustomerChangeAllowed(
    tenantId: string,
    currentCustomerId: string,
    dto: UpdateSalesOrderDto,
  ) {
    if (!dto.customer_id || dto.customer_id === currentCustomerId) {
      return Promise.resolve(() => Promise.resolve());
    }
    return this.assertCustomerMayOrder(
      tenantId,
      dto.customer_id,
      dto,
      AuditLogAction.UPDATE,
    );
  }

  /** AUT-3337: an order-blocked recipient is refused like on a workshop order (AUT-4624). */
  private assertPayerMayOrder(
    tenantId: string,
    payerId: string | null | undefined,
    customerId: string,
    dto: CreateSalesOrderDto | UpdateSalesOrderDto,
  ) {
    return checkPayerBlock({
      db: this.prisma,
      tenantId,
      payerId,
      customerId,
      override: dto,
      entityType: 'SalesOrder',
      getUser: () => this.tenantContext.getAuthenticatedUser(),
    });
  }

  async create(createDto: CreateSalesOrderDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    await assertCustomerBelongsToTenant(
      this.prisma,
      createDto.customer_id,
      tenantId,
    );
    const recordBlockOverride = await this.assertCustomerMayOrder(
      tenantId,
      createDto.customer_id,
      createDto,
    );

    if (createDto.vehicle_id) {
      await assertVehicleBelongsToTenant(
        this.prisma,
        createDto.vehicle_id,
        tenantId,
      );
    }

    const billToCustomerId = await resolveSalesOrderPayer(
      this.prisma,
      tenantId,
      {
        customerId: createDto.customer_id,
        vehicleId: createDto.vehicle_id,
        billToCustomerId: createDto.billToCustomerId,
      },
    );
    const recordPayerException = await this.assertPayerMayOrder(
      tenantId,
      billToCustomerId,
      createDto.customer_id,
      createDto,
    );

    const catalogItemIds = createDto.items
      .map((item) => item.catalog_item_id)
      .filter((id): id is string => typeof id === 'string');
    await assertCatalogItemsBelongToTenant(
      this.prisma,
      catalogItemIds,
      tenantId,
    );

    const taxPolicy = await resolveSalesOrderTaxPolicy(
      this.prisma,
      tenantId,
      siteId,
    );
    const priced = await repriceLines(
      this.prisma,
      tenantId,
      { customerId: createDto.customer_id, siteId },
      createDto.items,
    );
    const lines = priced.map((item, position) => ({
      ...formatSalesOrderItem(tenantId, item, taxPolicy),
      id: randomUUID(),
      position,
    }));
    const itemsData = lines.map(({ reason, core, ...data }) => ({
      ...data,
      ...reason,
      ...core,
    }));
    const printDiscount = await showPartsDiscount(
      this.prisma,
      tenantId,
      orderPayerOf({
        customer_id: createDto.customer_id,
        bill_to_customer_id: billToCustomerId,
      }).customerId,
    );
    const totalAmount = sumSalesOrderItemTotals(lines);
    const quote = newQuoteFields(createDto.quote_valid_until);

    // Get and increment sales order number atomically under site lock
    const createdOrder = await this.prisma.$transaction(async (tx) => {
      await lockSitesAndAssertActive(
        tx,
        tenantId,
        [siteId],
        'FOR NO KEY UPDATE',
      );

      const orderNumber = await allocateSalesOrderNumber(tx, tenantId);

      const { liftCustomerLegacyRestrictionIfPresent } =
        await import('../../customer/customer-legacy-restriction.js');
      await liftCustomerLegacyRestrictionIfPresent(tx, {
        tenantId,
        customerId: createDto.customer_id,
        source: 'sales_order.create',
        reason: 'NEW_INTERACTION',
      });

      const include = {
        items: { include: { catalog_item: LINE_COST_SELECT } },
        customer: true,
        bill_to_customer: true,
        vehicle: true,
      } as const;
      let created = await tx.salesOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          order_number: orderNumber,
          customer_id: createDto.customer_id,
          bill_to_customer_id: billToCustomerId,
          vehicle_id: createDto.vehicle_id,
          notes: createDto.notes,
          payer_order_number: createDto.payerOrderNumber?.trim() || null,
          ...quote,
          total_amount: totalAmount,
          show_parts_discount: printDiscount,
          items: {
            create: itemsData,
          },
        },
        include,
      });
      await proposeSalesCoreCharges(
        tx,
        tenantId,
        itemsData.map((item) => item.id),
      );
      if (await syncSalesCoreLines(tx, { tenantId, orderId: created.id })) {
        await writeSalesOrderTotalFromLines(tx, { id: created.id, tenantId });
        created = await tx.salesOrder.findFirstOrThrow({
          where: { id: created.id, tenant_id: tenantId },
          include,
        });
      }
      await recordBlockOverride(tx, created.id);
      await recordPayerException({
        orderId: created.id,
        auditService: this.auditService,
        tx,
        action: AuditLogAction.CREATE,
      });
      return created;
    });

    // Lines in request order so clients can map ids back to rows.
    const position = new Map<string, number>(
      itemsData.map((item, index) => [item.id, index]),
    );
    return {
      ...createdOrder,
      ...(await this.coreLineCountry(
        tenantId,
        createdOrder.site_id,
        createdOrder.items.some(
          (item) => item.catalog_item?.is_starter_battery,
        ),
      )),
      // Linked lines last, so the rows of the request keep their index.
      items: toFlaggedLines(createdOrder.items).sort(
        (a, b) =>
          (position.get(a.id) ?? position.size) -
          (position.get(b.id) ?? position.size),
      ),
      ...priceChangedFlag(priced.some((line) => line.price_changed)),
      vehicle: createdOrder.vehicle
        ? stripVehicleIdentityResolutionState(createdOrder.vehicle)
        : createdOrder.vehicle,
    };
  }

  /** AUT-3368: the walk-in customer and the gross limit of the active site's legal entity. */
  async walkInSale() {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const site = await this.prisma.site.findFirst({
      where: { id: siteId, tenant_id: tenantId },
      select: {
        legal_entity: {
          select: { country_iso: true, small_amount_invoice_limit: true },
        },
      },
    });
    if (!site) throw new NotFoundException('Site not found');
    return {
      customer: await findOrCreateWalkInCustomer(this.prisma, tenantId),
      limitGross: smallAmountLimit(site.legal_entity).toFixed(2),
      countryIso: site.legal_entity.country_iso,
    };
  }

  async findAll(
    params?: Prisma.SalesOrderFindManyArgs | SalesOrderStatus,
    search?: string,
  ): Promise<{
    data: PublicSalesOrder[];
    total: number;
  }> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    if (isSalesOrderFindManyArgs(params)) {
      return findPaginatedSalesOrders(
        this.prisma,
        tenantId,
        withSalesOrderSearch(tenantId, params, search),
        siteId,
      );
    }

    const status = typeof params === 'string' ? params : undefined;
    return findDefaultSalesOrders(this.prisma, tenantId, status, siteId);
  }

  async findOne(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const order = await this.prisma.salesOrder.findFirst({
      where: { id, tenant_id: tenantId, site_id: { in: authorizedSiteIds } },
      include: {
        items: {
          include: {
            catalog_item: true,
          },
          orderBy: [...DOCUMENT_LINE_ORDER],
        },
        customer: true,
        bill_to_customer: true,
        vehicle: true,
        invoice: SALES_ORDER_INVOICE_SELECT,
        loaner_fee_booking: { select: { fee_unit_price_cents: true } },
        follow_up_of: SALES_ORDER_LINK_SELECT,
        follow_ups: {
          ...SALES_ORDER_LINK_SELECT,
          orderBy: { createdAt: 'asc' },
        },
        delivery: { select: SALES_DELIVERY_DETAIL_SELECT },
      },
    });
    if (!order) throw new NotFoundException(`Sales Order ${id} not found`);
    const { loaner_fee_booking: loanerFee, delivery, ...stored } = order;
    const orderForResponse = mapNestedCatalogItemsForHttp(stored);
    const grossPrices = loanerFeeGrossUnitPrices(
      order.items,
      loanerFee?.fee_unit_price_cents,
    );
    const itemIds = order.items.map((i) => i.id);
    const picked = await this.pickedQuantitiesByItem(itemIds);
    const reserved = await reservedQuantitiesByItem(this.prisma, itemIds);
    return {
      ...orderForResponse,
      items: orderForResponse.items.map((item, index) => ({
        ...item,
        gross_unit_price: grossPrices[index]?.toFixed(2) ?? null,
        // From the stored row: the mapper above turns the cost into a string.
        below_cost: flagBelowCost(order.items[index]).below_cost,
        starter_battery:
          order.items[index].catalog_item?.is_starter_battery === true,
        picked_quantity: (
          picked.get(item.id) ?? new Prisma.Decimal(0)
        ).toString(),
        reserved_quantity: (
          reserved.get(item.id) ?? new Prisma.Decimal(0)
        ).toString(),
      })),
      vehicle: orderForResponse.vehicle
        ? stripVehicleIdentityResolutionState(orderForResponse.vehicle)
        : orderForResponse.vehicle,
      delivery: delivery ? toSalesDeliveryDetail(delivery, order.status) : null,
      // AUT-4908: the battery rules follow the legal entity; only read for orders with a battery.
      ...(await this.coreLineCountry(
        tenantId,
        order.site_id,
        order.items.some((item) => item.catalog_item?.is_starter_battery),
      )),
    };
  }

  private async coreLineCountry(
    tenantId: string,
    siteId: string | null,
    hasBattery: boolean,
  ) {
    if (!hasBattery) return {};
    const country = await resolveInvoiceTaxCountry(this.prisma, tenantId, {
      site_id: siteId,
    });
    return country ? { core_line_country: country } : {};
  }

  /** The order with what only its page needs: may it be handed over for the collective invoice (AUT-4530)? */
  async findDetail(id: string) {
    const order = await this.findOne(id);
    const tenantId = await this.tenantContext.getTenantId();
    return {
      ...order,
      handover_offered: await isHandoverOffered(this.prisma, tenantId, id),
    };
  }

  /** Open picked quantity per line (picked minus released and consumed). */
  private async pickedQuantitiesByItem(
    itemIds: string[],
  ): Promise<Map<string, Prisma.Decimal>> {
    const picks =
      itemIds.length === 0
        ? []
        : await this.prisma.salesOrderItemPick.findMany({
            where: { sales_order_item_id: { in: itemIds } },
            select: {
              sales_order_item_id: true,
              quantity: true,
              released_quantity: true,
              consumed_quantity: true,
            },
          });
    const totals = new Map<string, Prisma.Decimal>();
    for (const pick of picks) {
      totals.set(
        pick.sales_order_item_id,
        (totals.get(pick.sales_order_item_id) ?? new Prisma.Decimal(0)).add(
          openPickQuantity(pick),
        ),
      );
    }
    return totals;
  }

  /** Concurrency, retarget, customer and vehicle checks that run before the update transaction. */
  private async assertUpdateTargets(
    tenantId: string,
    order: Awaited<ReturnType<SalesOrderService['findOne']>>,
    updateDto: UpdateSalesOrderDto,
  ): Promise<boolean> {
    assertDeliveredOrderUnchanged(order, updateDto);
    assertSalesOrderContentEditable(order, updateDto);

    // Fails early, before line checks that would misread lines the other person removed.
    await assertSalesOrderNotStale(
      this.prisma,
      tenantId,
      order,
      updateDto.expectedUpdatedAt,
    );

    if (
      updateDto.expectedSiteId !== undefined &&
      order.site_id &&
      updateDto.expectedSiteId !== order.site_id
    ) {
      throw new ConflictException(
        'Sales order site changed concurrently. Please refresh.',
      );
    }

    const isRetargeting =
      updateDto.siteId !== undefined && updateDto.siteId !== order.site_id;

    if (isRetargeting) {
      if (order.status !== SalesOrderStatus.DRAFT) {
        throw new UnprocessableEntityException(
          'Sales order site can only be changed while in DRAFT status',
        );
      }

      await assertActiveTargetSiteMembership(
        this.prisma,
        this.tenantContext,
        tenantId,
        updateDto.siteId!,
      );
    }

    if (updateDto.customer_id) {
      await assertCustomerBelongsToTenant(
        this.prisma,
        updateDto.customer_id,
        tenantId,
      );
    }

    if (updateDto.vehicle_id) {
      await assertVehicleBelongsToTenant(
        this.prisma,
        updateDto.vehicle_id,
        tenantId,
      );
    }

    return isRetargeting;
  }

  /** AUT-4354: the discount switch of a newly chosen recipient; undefined keeps the stored one. */
  private async newRecipientSwitch(
    tenantId: string,
    currentRecipientId: string,
    recipientId: string,
  ) {
    if (recipientId === currentRecipientId) return undefined;
    return showPartsDiscount(this.prisma, tenantId, recipientId);
  }

  /** The submitted lines with their server prices, ready to replace the stored ones. */
  private async priceReplacementItems(
    tenantId: string,
    order: Awaited<ReturnType<SalesOrderService['findOne']>>,
    updateDto: UpdateSalesOrderDto,
  ) {
    if (!updateDto.items) {
      return { repriced: undefined, replacement: undefined };
    }
    const siteId = updateDto.siteId ?? order.site_id;
    const repriced = await repriceOrderLines(
      this.prisma,
      tenantId,
      { customerId: updateDto.customer_id ?? order.customer_id, siteId },
      updateDto.items,
      order.items,
    );
    const replacement = await prepareReplacementItems(
      this.prisma,
      tenantId,
      repriced.lines,
      await resolveSalesOrderTaxPolicy(this.prisma, tenantId, siteId),
      new Map(order.items.map((item) => [item.id, item.tax_rate])),
    );
    return { repriced, replacement };
  }

  async update(id: string, updateDto: UpdateSalesOrderDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const order = await this.findOne(id);

    const isRetargeting = await this.assertUpdateTargets(
      tenantId,
      order,
      updateDto,
    );

    const recordBlockOverride = await this.assertCustomerChangeAllowed(
      tenantId,
      order.customer_id,
      updateDto,
    );

    const { repriced, replacement } = await this.priceReplacementItems(
      tenantId,
      order,
      updateDto,
    );

    const nextStatus = updateDto.status;
    if (nextStatus !== undefined && nextStatus !== order.status) {
      assertSalesOrderStatusTransition(order.status, nextStatus);
    }

    const nextPayer = await nextSalesOrderPayer(
      this.prisma,
      tenantId,
      order,
      updateDto,
    );
    const recordPayerException = await this.assertPayerMayOrder(
      tenantId,
      nextPayer,
      updateDto.customer_id ?? order.customer_id,
      updateDto,
    );

    const recipientBefore = orderPayerOf(order).customerId;
    const recipientAfter = orderPayerOf({
      customer_id: updateDto.customer_id ?? order.customer_id,
      bill_to_customer_id:
        nextPayer === undefined ? order.bill_to_customer_id : nextPayer,
    }).customerId;
    const orderNumber = nextSalesOrderNumber(
      updateDto.payerOrderNumber,
      recipientBefore !== recipientAfter,
    );
    assertSalesOrderNumberEditable(order, orderNumber);

    const fieldData: Prisma.SalesOrderUncheckedUpdateManyInput = {
      bill_to_customer_id: nextPayer,
      customer_id: updateDto.customer_id,
      vehicle_id: vehicleAfterUpdate(order.customer_id, updateDto),
      notes: updateDto.notes,
      payer_order_number: orderNumber,
      quote_valid_until: changedQuoteValidity(order, updateDto),
    };
    fieldData.show_parts_discount = await this.newRecipientSwitch(
      tenantId,
      recipientBefore,
      recipientAfter,
    );

    if (isRetargeting) {
      fieldData.site_id = updateDto.siteId;
    }

    const persistedSiteId = assertPersistedSiteId(
      order.site_id,
      'Sales order site ownership is required',
    );
    const statusChanging =
      nextStatus !== undefined && nextStatus !== order.status;

    const pickScope =
      replacement || isRetargeting
        ? await this.salesPicks.findScope()
        : undefined;
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const siteIds = isRetargeting
      ? [persistedSiteId, updateDto.siteId!]
      : [persistedSiteId];
    // A notes or line edit stays possible on an inactive site.
    const lockOrderSites =
      isRetargeting || statusChanging ? lockSitesAndAssertActive : lockSites;

    const actorUserId = await this.findCreditOverrideActor(
      tenantId,
      updateDto.creditLimitReason,
    );

    return this.prisma
      .$transaction(async (tx) => {
        // Sites before the order row, the order invoice finalization takes them in. Every edit takes
        // the site lock: it writes the order row more than once, and each later write re-checks the
        // site key, so an edit holding only the row would deadlock against a holder of the site.
        await lockOrderSites(tx, tenantId, siteIds, 'FOR NO KEY UPDATE');
        // An invoice created meanwhile is reported as such, before the version check below.
        await lockSalesOrderRow(tx, tenantId, authorizedSiteIds, id);
        if (touchesSalesOrderContent(order, updateDto)) {
          await assertNotInvoicedMeanwhile(tx, tenantId, id);
        }
        const current = await lockSalesOrderForUpdate(tx, {
          id,
          tenantId,
          siteId: persistedSiteId,
          authorizedSiteIds,
          expectedUpdatedAt: updateDto.expectedUpdatedAt,
        });
        assertDeliveredOrderUnchanged(current, updateDto);
        assertSalesOrderContentEditable(current, updateDto);
        assertSalesOrderNumberEditable(current, orderNumber);
        // AUT-3363: freed before the lines change (a removed line must hold nothing), taken again below.
        const resyncStock = statusChanging || replacement !== undefined;
        if (resyncStock || isRetargeting) {
          // All stock rows at once, with those of the articles the edit brings in.
          await lockOrderForStock(
            tx,
            tenantId,
            id,
            replacement?.items.flatMap((item) => item.catalog_item_id ?? []),
          );
        }
        if (resyncStock) {
          await releaseOrderReservations(tx, tenantId, id);
        }

        if (isRetargeting) {
          // Picks sit on the old site's pick location, so they go back to their bins first.
          await this.salesPicks.releaseForOrder(tx, id, pickScope);
        }

        await persistSalesOrderUpdate(tx, {
          id,
          tenantId,
          currentStatus: order.status,
          nextStatus,
          fieldData,
          currentSiteId: persistedSiteId,
          isRetargeting,
          touchesContent: touchesSalesOrderContent(current, updateDto),
        });
        await recordBlockOverride(tx, id);
        await recordPayerException({
          orderId: id,
          auditService: this.auditService,
          tx,
        });

        if (replacement) {
          await reconcileSalesOrderItems(tx, {
            salesOrderId: id,
            tenantId,
            items: replacement.items,
            releaseLines: (inner, reductions) =>
              this.salesPicks.releaseForReductions(
                inner,
                reductions,
                pickScope,
              ),
          });
          await writeSalesOrderTotalFromLines(tx, { id, tenantId });
        } else if (
          // AUT-4908: the new site's country decides deposit and rates.
          isRetargeting &&
          (await syncSalesCoreLines(tx, { tenantId, orderId: id }))
        ) {
          await writeSalesOrderTotalFromLines(tx, { id, tenantId });
        }

        const siteIdAfterWrite = isRetargeting
          ? assertPersistedSiteId(
              updateDto.siteId,
              'Sales order target site is required',
            )
          : persistedSiteId;
        const refreshed = await tx.salesOrder.findFirst({
          where: { id, tenant_id: tenantId, site_id: siteIdAfterWrite },
          include: {
            items: {
              include: { catalog_item: LINE_COST_SELECT },
              orderBy: [...DOCUMENT_LINE_ORDER],
            },
          },
        });

        if (!refreshed) {
          throw new NotFoundException('Sales order not found');
        }

        if (resyncStock) {
          await syncOrderReservations(tx, {
            tenantId,
            siteId: siteIdAfterWrite,
            orderId: id,
          });
        }

        if (statusChanging) {
          await assertSalesOrderCreditAcknowledged({
            tx,
            tenantId,
            salesOrderId: id,
            nextStatus,
            reason: updateDto.creditLimitReason,
            actorUserId,
            auditService: this.auditService,
          });
        }

        return {
          ...sortItemsByRequest(
            { ...refreshed, items: toFlaggedLines(refreshed.items) },
            replacement?.items,
          ),
          price_changed: repriced?.priceChanged ?? false,
        };
      })
      .then(async (saved) => ({
        ...saved,
        ...(await this.coreLineCountry(
          tenantId,
          saved.site_id,
          Boolean(saved.items?.some((item) => 'starter_battery' in item)),
        )),
      }));
  }

  /** Only an override of the credit limit is logged with its actor (AUT-4520). */
  private async findCreditOverrideActor(tenantId: string, reason?: string) {
    return reason
      ? findActorUserId({
          prisma: this.prisma,
          tenantContext: this.tenantContext,
          tenantId,
        })
      : null;
  }

  /** AUT-3373: bills what the site has in stock; the rest moves to a linked follow-up order. */
  createPartialInvoiceFromOrder(orderId: string, creditLimitReason?: string) {
    return this.createInvoiceFromOrder(orderId, creditLimitReason, true);
  }

  async createInvoiceFromOrder(
    orderId: string,
    creditLimitReason?: string,
    onlyInStock = false,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    // Validate transaction date against lock period
    await this.financeService.validateTransactionDate(new Date());

    const order = await this.findOne(orderId);

    if (order.status === SalesOrderStatus.INVOICED) {
      throw new BadRequestException('Order is already invoiced');
    }

    if (order.invoice) {
      throw orderAlreadyHasInvoice(order.invoice.id);
    }

    if (order.status === SalesOrderStatus.CANCELLED) {
      throw orderIsCancelled();
    }

    assertNotSalesQuote(order.status);
    assertNotDelivered(order.status);

    if (order.items.length === 0) {
      throw orderHasNoItems();
    }

    const siteId = assertPersistedSiteId(
      order.site_id,
      'Sales order site ownership is required',
    );
    const actorUserId = await this.findCreditOverrideActor(
      tenantId,
      creditLimitReason,
    );
    try {
      return await this.prisma.$transaction((tx) =>
        createDraftInvoiceFromOrder(tx, {
          tenantId,
          siteId,
          orderId: order.id,
          prepareLines: onlyInStock
            ? () =>
                splitOffMissingQuantities(tx, {
                  tenantId,
                  siteId,
                  orderId: order.id,
                  auditService: this.auditService,
                })
            : undefined,
          assertCreditLimit: () =>
            assertSalesOrderCreditAcknowledged({
              tx,
              tenantId,
              salesOrderId: order.id,
              nextStatus: SalesOrderStatus.COMPLETED,
              reason: creditLimitReason,
              actorUserId,
              auditService: this.auditService,
            }),
        }),
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // A concurrent request created the invoice first: name it so the client opens it.
        // Read after the transaction, which the unique violation has aborted.
        const existing = await this.prisma.invoice.findFirst({
          where: { tenant_id: tenantId, sales_order_id: order.id },
          select: { id: true },
        });
        throw orderAlreadyHasInvoice(existing?.id);
      }
      throw error;
    }
  }

  async remove(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.salesOrder.findFirst({
        where: {
          id,
          tenant_id: tenantId,
          site_id: { in: authorizedSiteIds },
          status: { in: DELETABLE_SALES_ORDER_STATUSES },
          invoice: null,
        },
        select: { id: true },
      });
      if (!order) {
        throw new BadRequestException(
          'Sales order can only be deleted when it is DRAFT or an open quote and has no invoice.',
        );
      }
      await releaseOrderReservations(tx, tenantId, order.id);
      await this.salesPicks.releaseForOrder(tx, order.id);
      const result = await tx.salesOrder.deleteMany({
        where: {
          id,
          tenant_id: tenantId,
          status: { in: DELETABLE_SALES_ORDER_STATUSES },
          invoice: null,
        },
      });
      if (result.count === 0) {
        throw new BadRequestException(
          'Sales order can only be deleted when it is DRAFT or an open quote and has no invoice.',
        );
      }
    });

    return { id };
  }

  /**
   * Ends an order that has no invoice: picked parts go back to their bins, the lines stay readable and the
   * reason is kept.
   */
  async cancel(
    id: string,
    reason: string,
    downPaymentResolution?: DownPaymentResolution,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const where = {
      id,
      tenant_id: tenantId,
      site_id: { in: authorizedSiteIds },
    };
    const found = await this.prisma.salesOrder.findFirst({
      where,
      select: { site_id: true },
    });
    if (!found) throw new NotFoundException(`Sales Order ${id} not found`);
    const siteId = assertPersistedSiteId(
      found.site_id,
      'Sales order site ownership is required',
    );
    const pickScope = await this.salesPicks.findScope();

    const creditNoteIds = await this.prisma.$transaction(async (tx) => {
      // Sites before the order row, the order invoice creation and finalization take them in.
      await lockSites(tx, tenantId, [siteId], 'FOR NO KEY UPDATE');
      await lockSalesOrderRow(tx, tenantId, [siteId], id);
      const order = await tx.salesOrder.findFirst({
        where,
        select: { status: true, invoice: { select: { id: true } } },
      });
      if (!order) throw new NotFoundException(`Sales Order ${id} not found`);
      if (order.status === SalesOrderStatus.CANCELLED) {
        throw orderIsCancelled();
      }
      // A quote is rejected, not cancelled.
      assertNotSalesQuote(order.status);
      assertNotDelivered(order.status);
      if (order.invoice || order.status === SalesOrderStatus.INVOICED) {
        throw orderAlreadyHasInvoice(order.invoice?.id);
      }
      await releaseOrderReservations(tx, tenantId, id);
      await this.salesPicks.releaseForOrder(tx, id, pickScope);
      await tx.salesOrder.updateMany({
        where: { id, tenant_id: tenantId },
        data: {
          status: SalesOrderStatus.CANCELLED,
          cancel_reason: reason,
          cancelled_at: new Date(),
        },
      });
      return this.downPayments.creditOpenDownPayments(tx, {
        tenantId,
        source: { sales_order_id: id },
        resolution: downPaymentResolution,
        reason,
      });
    });
    await this.downPayments.requestPdfs(creditNoteIds);

    return this.findOne(id);
  }

  /** "Bereitgelegt": picks one line or every article line up to its ordered quantity. */
  pickToOrdered(orderId: string, itemId?: string) {
    return this.salesPicks.pickToOrdered(orderId, itemId);
  }

  /** "Kommissionierung zurücksetzen": releases the picks of the order or of one line. */
  releasePicks(orderId: string, itemId?: string) {
    return this.salesPicks.releasePicks(orderId, itemId);
  }
}
