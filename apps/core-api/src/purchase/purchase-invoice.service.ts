import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CreatePurchaseInvoiceDto,
  PostPurchaseInvoiceDto,
  type UpdatePurchaseInvoiceDto,
} from './dto/create-purchase-invoice.dto.js';
import {
  claimDraftRevision,
  PURCHASE_INVOICE_STALE_CODE,
} from './purchase-invoice-draft-conflict.js';
import {
  ACTIVE_BILL_WHERE,
  claimReceiptForNewBill,
  type EInvoiceBillOrigin,
} from './purchase-invoice-e-invoice.js';
import {
  assertEInvoiceCompany,
  assertEInvoiceHead,
  carryOverEInvoiceLines,
} from './purchase-invoice-e-invoice-lines.js';
import { withEInvoiceDetail } from './purchase-invoice-e-invoice.view.js';
import { PurchaseInvoiceStatus, PurchaseTaxCode, Prisma } from '@prisma/client';
import { chunkedPromiseAll } from '../common/utils/promise.util.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  buildPurchaseInvoiceListWhere,
  type PurchaseInvoiceDocumentFilter,
  type PurchaseInvoiceHoldFilter,
} from './purchase-invoice-list-cursor.js';
import { purchaseInvoiceOffsetOrderBy } from './purchase-invoice-offset-sort.js';
import { SKONTO_DEADLINE_SORT } from './purchase-invoice-skonto-sort.js';
import {
  assertValidPurchaseInvoiceDue,
  summarizePurchaseInvoices,
  type PurchaseInvoiceDueFilter,
} from './purchase-invoice-due.js';
import { fetchPurchaseInvoiceOffsetRows } from './purchase-invoice-offset-rows.js';
import {
  PURCHASE_INVOICE_CANCEL_ERROR_CODES,
  PurchaseInvoiceLifecycleService,
} from './purchase-invoice-lifecycle.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { recordPurchaseCreateAudit } from './purchase-order-audit.helpers.js';
import { resolveCurrentUser } from '../site/site.authorization.js';
import { PurchaseInvoicePaymentService } from './purchase-invoice-payment.service.js';
import {
  openAmount,
  withPaymentSummary,
} from './purchase-invoice-payment.helpers.js';
import {
  holdDetail,
  toPurchaseInvoiceListRow,
  UNRELEASED_HOLD,
} from './purchase-invoice-hold.js';
import type { RecordPurchaseInvoicePaymentDto } from './dto/purchase-invoice-payment.dto.js';
import {
  aggregatePoItemTotals,
  assertPurchaseInvoiceInput,
  billTransaction,
  calculateLineAmounts,
  replacementLineItems,
  resolvePurchaseTaxPolicy,
  assertPoItemsOfVendor,
  normalizeVendorInvoiceNumber,
  lockVendorBillNumbers,
  poItemNotFound,
  PoItemWithOrderVendor,
} from './purchase-invoice.helpers.js';
import { assertInvoiceDateInRangeForSite } from './purchase-invoice-date.js';
import { withCostTypes } from './purchase-cost-type.js';
import { BILLED_LINES_SELECT } from './purchase-billed-goods.helpers.js';
import {
  LINE_VEHICLE_SELECT,
  toBilledGoodsDetail,
} from './purchase-billed-goods.view.js';
import {
  assertVehicleLinesFit,
  assertVehiclesOfCompany,
  loadLinkablePurchases,
} from '../vehicle-stock/bills/vehicle-bill-line.queries.js';
import {
  assertLinesOfBillCompany,
  assertStoredLinesOfBillCompany,
  COMPANY_LINE_SELECT,
} from './purchase-invoice-company.js';
import { savedPostingDate } from './purchase-posting-date.js';
import { lockPurchaseOrderItems } from './purchase-lock.helpers.js';
import {
  complainedUnits,
  DELIVERY_RECEIPT_SELECT,
  receiptDeliveries,
  type ReceivedUnits,
} from './purchase-receipt-deliveries.js';
import { billLegalEntityIds } from './purchase-invoice-period.js';
import { loadFiscalLock } from '../finance/fiscal-lock.helpers.js';

import { findSimilarVendorInvoice } from './purchase-invoice-similar.js';
import {
  omitDocumentStorage,
  toDetailWithDocument,
} from './purchase-invoice-document.helpers.js';
import { withLateDocumentActor } from './purchase-invoice-late-document.js';

import { legacyAccessOfRole } from '../permissions/permission-resolver.js';
import {
  assertAuthorizedLegalEntity,
  purchaseLegalEntityWhere,
  resolveAuthorizedPurchaseScope,
} from './purchase-legal-entity-scope.js';

import Decimal = Prisma.Decimal;

/** Skonto deadline is a calendar day: store it as UTC midnight of the sent yyyy-MM-dd. */
function skontoSnapshot(data: {
  skontoDeadline?: string | null;
  skontoPercent?: number | null;
}) {
  const hasSkonto = data.skontoDeadline != null && data.skontoPercent != null;
  return {
    skonto_deadline: hasSkonto
      ? new Date(`${data.skontoDeadline!.slice(0, 10)}T00:00:00.000Z`)
      : null,
    skonto_percent: hasSkonto ? data.skontoPercent : null,
  };
}

type UnbilledOrderItem = Prisma.PurchaseOrderItemGetPayload<{
  include: {
    purchase_order: { include: { site: { select: { name: true } } } };
    catalog_item: true;
  };
}> & {
  purchase_invoice_lines?: Array<{ quantity: Prisma.Decimal }>;
  receipt_lines: ReceivedUnits[];
};

function toUnbilledReceiptItem(
  item: UnbilledOrderItem,
  complained: ReceivedUnits[],
  invoiceId?: string,
) {
  const own = invoiceId ? (item.purchase_invoice_lines ?? []) : [];
  const billedElsewhere = own.reduce(
    (rest, line) => rest.minus(line.quantity),
    new Decimal(item.quantity_invoiced),
  );
  const pending = new Decimal(item.quantity_received).minus(billedElsewhere);
  // Still to come on an open order and not billed by another bill.
  const awaited = ['SENT', 'PARTIAL'].includes(item.purchase_order.status)
    ? new Decimal(item.quantity).minus(
        Decimal.max(item.quantity_received, billedElsewhere),
      )
    : new Decimal(0);
  const deliveries = receiptDeliveries([...item.receipt_lines, ...complained]);
  return {
    purchaseOrderItemId: item.id,
    purchaseOrderId: item.purchase_order_id,
    purchaseOrderNumber: item.purchase_order.order_number,
    siteName: item.purchase_order.site?.name ?? null,
    catalogItemId: item.catalog_item_id,
    catalogItemName: item.catalog_item.name,
    quantityReceived: Number(item.quantity_received),
    quantityInvoiced: Number(item.quantity_invoiced),
    quantityBilledElsewhere: billedElsewhere.toNumber(),
    quantityPending: Math.max(0, pending.toNumber()),
    quantityAwaited: Math.max(0, awaited.toNumber()),
    lastUnitCost: item.unit_cost === null ? null : Number(item.unit_cost),
    priceEstimated: item.cost_estimated,
    deliveryNoteNumbers: [
      ...new Set(deliveries.flatMap((row) => row.deliveryNoteNumber ?? [])),
    ],
    deliveries,
    unit: item.catalog_item.unit,
    onCurrentInvoice: own.length > 0,
  };
}

/** Who did a step of the bill's history. */
const HISTORY_USER_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
} as const;

@Injectable()
export class PurchaseInvoiceService {
  constructor(
    private prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly lifecycleService: PurchaseInvoiceLifecycleService,
    private readonly paymentService: PurchaseInvoicePaymentService,
    private readonly siteContext: SiteContextService,
  ) {}

  private async authorizedLegalEntityIds(tenantId: string): Promise<string[]> {
    const { authorizedLegalEntityIds } = await resolveAuthorizedPurchaseScope(
      this.prisma,
      this.siteContext,
      tenantId,
    );
    return authorizedLegalEntityIds;
  }

  private async assertInvoiceDatePlausible(
    tenantId: string,
    invoiceDate: string,
  ) {
    await assertInvoiceDateInRangeForSite(
      this.prisma,
      tenantId,
      await this.siteContext.getSiteId(),
      invoiceDate,
    );
  }

  /** VAT rates of the legal entity country behind the caller's active site. */
  private async resolveTaxPolicy(tenantId: string) {
    return resolvePurchaseTaxPolicy(
      this.prisma,
      tenantId,
      await this.siteContext.getSiteId(),
    );
  }

  /** Allowed VAT rates and the preselected standard rate for the bill form. */
  async getTaxPolicy() {
    const tenantId = await this.tenantContext.getTenantId();
    return this.resolveTaxPolicy(tenantId);
  }

  /**
   * Company and sites whose receipts are offered. A saved bill has its own company. A bill with an e-invoice
   * takes new order lines only from the caller's sites (AUT-4302), so no others are offered.
   */
  private async receiptScope(
    tenantId: string,
    scope: {
      invoiceId?: string;
      legalEntityId?: string;
      purchaseOrderId?: string;
    },
  ): Promise<{ companyId: string | null; siteIds: string[] | null }> {
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    if (!scope.invoiceId) {
      assertAuthorizedLegalEntity(authorized, scope.legalEntityId);
      const companyId = await this.newBillCompanyId(tenantId, scope);
      return { companyId, siteIds: null };
    }
    const bill = await this.prisma.purchaseInvoice.findFirst({
      where: {
        id: scope.invoiceId,
        tenant_id: tenantId,
        ...purchaseLegalEntityWhere(authorized),
      },
      select: { legal_entity_id: true, supplier_e_invoice_receipt_id: true },
    });
    if (!bill) throw new NotFoundException('Invoice not found');
    return {
      companyId: bill.legal_entity_id ?? null,
      siteIds: bill.supplier_e_invoice_receipt_id
        ? await this.siteContext.listAuthorizedSiteIds()
        : null,
    };
  }

  /**
   * AUT-4592: a new bill passes the chosen company, else the one of the given order counts, else the one a
   * new bill would get. Null = no company known.
   */
  private async newBillCompanyId(
    tenantId: string,
    scope: { legalEntityId?: string; purchaseOrderId?: string },
  ): Promise<string | null> {
    if (scope.legalEntityId) return scope.legalEntityId;
    if (scope.purchaseOrderId) {
      const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
      const order = await this.prisma.purchaseOrder.findFirst({
        where: {
          id: scope.purchaseOrderId,
          tenant_id: tenantId,
          site_id: { in: authorizedSiteIds },
        },
        select: { site: { select: { legal_entity_id: true } } },
      });
      if (order?.site) return order.site.legal_entity_id;
    }
    return this.resolveLegalEntityId(tenantId);
  }

  /**
   * AUT-4613: last locked day for the posting date of a supplier bill or credit: of the chosen company, else of
   * the saved bill, else of the company a new document would get.
   */
  async postingLock(billId?: string, legalEntityId?: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    if (billId && !legalEntityId) {
      const bill = await this.prisma.purchaseInvoice.findFirst({
        where: {
          id: billId,
          tenant_id: tenantId,
          ...purchaseLegalEntityWhere(authorized),
        },
        select: { id: true },
      });
      if (!bill) throw new NotFoundException('Invoice not found');
    }
    const entityIds =
      billId && !legalEntityId
        ? [...(await billLegalEntityIds(this.prisma, tenantId, billId))]
        : [await this.resolveLegalEntityId(tenantId, legalEntityId)];
    const locks = await Promise.all(
      (entityIds.length > 0 ? entityIds : [null]).map((entityId) =>
        loadFiscalLock(this.prisma, tenantId, entityId),
      ),
    );
    const latest = locks
      .flatMap((lock) => (lock ? [lock.day.toISOString().slice(0, 10)] : []))
      .sort()
      .at(-1);
    return { lockDay: latest ?? null };
  }

  /**
   * Order lines a bill of this vendor can be linked to: delivered and not billed, or ordered and not yet
   * delivered (bill before goods, AUT-4594). Quantities are those open for the bill being edited.
   */
  async getUnbilledReceipts(
    vendorId: string,
    invoiceId?: string,
    legalEntityId?: string,
    purchaseOrderId?: string,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const { companyId, siteIds } = await this.receiptScope(tenantId, {
      invoiceId,
      legalEntityId,
      purchaseOrderId,
    });
    // The bill's own lines stay listed, else the form would take them for another company's.
    const ownLines: Prisma.PurchaseOrderItemWhereInput[] = invoiceId
      ? [
          {
            purchase_invoice_lines: {
              some: { purchase_invoice_id: invoiceId },
            },
          },
        ]
      : [];
    const poItems = await this.prisma.purchaseOrderItem.findMany({
      where: {
        tenant_id: tenantId,
        ...(siteIds && {
          AND: {
            OR: [{ purchase_order: { site_id: { in: siteIds } } }, ...ownLines],
          },
        }),
        purchase_order: {
          vendor_id: vendorId,
          // Orders without a site have no company: they stay visible (marked in the form).
          ...(companyId && {
            OR: [{ site_id: null }, { site: { legal_entity_id: companyId } }],
          }),
        },
        OR: [
          { quantity_received: { gt: 0 } },
          { purchase_order: { status: { in: ['SENT', 'PARTIAL'] } } },
          ...ownLines,
        ],
      },
      include: {
        purchase_order: { include: { site: { select: { name: true } } } },
        catalog_item: true,
        receipt_lines: {
          where: { tenant_id: tenantId, receipt: { reversed_at: null } },
          select: {
            quantity: true,
            receipt: { select: DELIVERY_RECEIPT_SELECT },
          },
        },
        ...(invoiceId && {
          purchase_invoice_lines: {
            where: {
              purchase_invoice_id: invoiceId,
            },
          },
        }),
      },
    });

    const complained = await complainedUnits(this.prisma, tenantId, poItems);
    return poItems
      .map((item) =>
        toUnbilledReceiptItem(item, complained.get(item.id) ?? [], invoiceId),
      )
      .filter(
        (row) =>
          row.quantityPending > 0 ||
          row.quantityAwaited > 0 ||
          row.onCurrentInvoice,
      )
      .map((row) => ({
        purchaseOrderItemId: row.purchaseOrderItemId,
        purchaseOrderId: row.purchaseOrderId,
        purchaseOrderNumber: row.purchaseOrderNumber,
        siteName: row.siteName,
        catalogItemId: row.catalogItemId,
        catalogItemName: row.catalogItemName,
        quantityReceived: row.quantityReceived,
        quantityInvoiced: row.quantityInvoiced,
        quantityBilledElsewhere: row.quantityBilledElsewhere,
        quantityPending: row.quantityPending,
        quantityAwaited: row.quantityAwaited,
        lastUnitCost: row.lastUnitCost,
        priceEstimated: row.priceEstimated,
        deliveryNoteNumbers: row.deliveryNoteNumbers,
        deliveries: row.deliveries,
        unit: row.unit,
      }));
  }

  /** AUT-4881: received cars of this supplier a line of the bill can name. */
  async getLinkableVehiclePurchases(
    vendorId: string,
    invoiceId?: string,
    legalEntityId?: string,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const { companyId, siteIds } = await this.receiptScope(tenantId, {
      invoiceId,
      legalEntityId,
    });
    const purchases = await loadLinkablePurchases(this.prisma, tenantId, {
      vendorId,
      legalEntityId: companyId,
    });
    const visible = purchases.filter(
      ({ site_id: siteId }) => !siteIds || (siteId && siteIds.includes(siteId)),
    );
    return visible.map((purchase) => ({
      id: purchase.id,
      purchase_number: purchase.purchase_number,
      vehicle: `${purchase.make} ${purchase.model}`,
      seller_invoice_number: purchase.seller_invoice_number,
      purchase_price: purchase.purchase_price.toFixed(2),
      tax_basis: purchase.tax_basis,
    }));
  }

  /** Returns the supplier, or rejects one of another tenant. */
  private async assertVendorExists(tenantId: string, vendorId: string) {
    const vendorExists = await this.prisma.vendor.findFirst({
      where: { id: vendorId, tenant_id: tenantId },
    });
    if (!vendorExists) {
      throw new BadRequestException(
        'Vendor not found or belongs to another tenant',
      );
    }
    return vendorExists;
  }

  /**
   * AUT-2882: legal entity of a new bill. An explicit choice must belong to the
   * tenant and, when `country` is given, lie in that country: the VAT rates of
   * the bill were checked against it (AUT-2883). Otherwise the entity of the
   * active site, else the tenant's only one.
   */
  private async resolveLegalEntityId(
    tenantId: string,
    requested?: string,
    country?: string,
  ): Promise<string | null> {
    if (requested) {
      const entity = await this.prisma.legalEntity.findFirst({
        where: { id: requested, tenant_id: tenantId },
        select: { id: true, country_iso: true },
      });
      if (!entity) {
        throw new BadRequestException(
          'Legal entity not found or belongs to another tenant',
        );
      }
      assertAuthorizedLegalEntity(
        await this.authorizedLegalEntityIds(tenantId),
        entity.id,
        'Legal entity not found or belongs to another tenant',
      );
      if (country && entity.country_iso !== country) {
        throw new BadRequestException(
          'The legal entity must be in the same country as the active site.',
        );
      }
      return entity.id;
    }
    const activeSite = await this.siteContext.tryGetSite();
    if (activeSite?.legal_entity_id) {
      return activeSite.legal_entity_id;
    }
    const entities = await this.prisma.legalEntity.findMany({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true },
      take: 2,
    });
    return entities.length === 1 ? entities[0].id : null;
  }

  /** Country whose VAT rules apply to a bill: the legal entity of the active site. */
  private async activeSiteCountry(tenantId: string): Promise<string> {
    const site = await this.prisma.site.findFirst({
      where: { id: await this.siteContext.getSiteId(), tenant_id: tenantId },
      select: { legal_entity: { select: { country_iso: true } } },
    });
    if (!site) throw new NotFoundException('Active site not found');
    return site.legal_entity.country_iso;
  }

  private async validateAndGetPoItems(
    tx: Prisma.TransactionClient,
    tenantId: string,
    vendorId: string,
    poItemTotals: Map<string, number>,
    billCompanyId: string | null,
  ) {
    if (poItemTotals.size === 0) return;

    const poItemIds = Array.from(poItemTotals.keys());
    const poItems = await tx.purchaseOrderItem.findMany({
      where: { tenant_id: tenantId, id: { in: poItemIds } },
      include: {
        catalog_item: { select: COMPANY_LINE_SELECT.catalog_item.select },
        purchase_order: {
          select: {
            vendor_id: true,
            ...COMPANY_LINE_SELECT.purchase_order.select,
          },
        },
      },
    });

    const poItemsById = new Map<string, PoItemWithOrderVendor>(
      poItems.map((poItem) => [poItem.id, poItem]),
    );

    assertPoItemsOfVendor(poItemsById, poItemTotals, vendorId);
    assertLinesOfBillCompany(poItems, billCompanyId);
  }

  private async adjustPoItemInvoicedQuantities(
    tx: Prisma.TransactionClient,
    tenantId: string,
    itemsToAdjust: Array<[string, number]>,
    operation: 'increment' | 'decrement',
  ) {
    await chunkedPromiseAll(itemsToAdjust, async ([poItemId, quantity]) => {
      return tx.purchaseOrderItem.updateMany({
        where: { id: poItemId, tenant_id: tenantId },
        data: {
          quantity_invoiced: {
            [operation]: quantity,
          },
        },
      });
    });
  }

  /**
   * The existing bill of this vendor with the same bill number (normalized: case and whitespace), or null.
   * Tenant-scoped; the bill being edited and cancelled bills are excluded.
   */
  async findDuplicateVendorInvoice(
    client: Prisma.TransactionClient | PrismaService,
    tenantId: string,
    vendorId: string,
    vendorInvoiceNumber: string,
    excludeId?: string,
  ) {
    const wanted = normalizeVendorInvoiceNumber(vendorInvoiceNumber);
    if (!wanted) return null;
    return client.purchaseInvoice.findFirst({
      where: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        vendor_invoice_number_normalized: wanted,
        ...ACTIVE_BILL_WHERE,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true, vendor_invoice_number: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async assertVendorInvoiceNumberUnique(
    client: Prisma.TransactionClient,
    tenantId: string,
    vendorId: string,
    vendorInvoiceNumber: string,
    excludeId?: string,
  ) {
    await lockVendorBillNumbers(client, tenantId, vendorId);
    const duplicate = await this.findDuplicateVendorInvoice(
      client,
      tenantId,
      vendorId,
      vendorInvoiceNumber,
      excludeId,
    );
    if (duplicate) {
      throw new ConflictException({
        code: 'PURCHASE_INVOICE_DUPLICATE_NUMBER',
        message:
          'A bill with this vendor bill number already exists for this vendor.',
      });
    }
  }

  async checkDuplicate(
    vendorId: string,
    vendorInvoiceNumber: string,
    excludeId?: string,
    invoiceDate?: string,
    amount?: string,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const duplicate = await this.findDuplicateVendorInvoice(
      this.prisma,
      tenantId,
      vendorId,
      vendorInvoiceNumber,
      excludeId,
    );
    return {
      duplicate: duplicate
        ? {
            id: duplicate.id,
            vendorInvoiceNumber: duplicate.vendor_invoice_number,
          }
        : null,
      similar: duplicate
        ? null
        : await findSimilarVendorInvoice(this.prisma, tenantId, {
            vendorId,
            vendorInvoiceNumber,
            excludeId,
            invoiceDate,
            amount,
          }),
    };
  }

  /** AUT-4302: order lines newly set on a bill with an e-invoice must be at a site the caller may use. */
  private async assertOrderItemsAuthorized(
    tx: Prisma.TransactionClient,
    tenantId: string,
    itemIds: string[],
  ) {
    if (itemIds.length === 0) return;
    const authorized = await tx.purchaseOrderItem.count({
      where: {
        tenant_id: tenantId,
        id: { in: itemIds },
        purchase_order: {
          site_id: { in: await this.siteContext.listAuthorizedSiteIds() },
        },
      },
    });
    if (authorized < itemIds.length) throw poItemNotFound();
  }

  /**
   * `keepInvoiceDate`: a copy takes over a stored date, which the draft form then asks to correct.
   * `eInvoice`: links the draft to a received e-invoice (AUT-4302); a parallel draft for it gets a 409.
   */
  async create(
    createDto: CreatePurchaseInvoiceDto,
    {
      keepInvoiceDate = false,
      eInvoice,
    }: { keepInvoiceDate?: boolean; eInvoice?: EInvoiceBillOrigin } = {},
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const { items: sentItems, ...data } = createDto;
    const items = eInvoice ? sentItems : carryOverEInvoiceLines(sentItems, []);
    assertPurchaseInvoiceInput(createDto);
    if (!keepInvoiceDate) {
      await this.assertInvoiceDatePlausible(tenantId, data.invoiceDate);
    }

    const vendor = await this.assertVendorExists(tenantId, data.vendorId);
    const legalEntityId = await this.resolveLegalEntityId(
      tenantId,
      data.legalEntityId,
      await this.activeSiteCountry(tenantId),
    );
    const taxPolicy = await this.resolveTaxPolicy(tenantId);
    const poItemTotals = aggregatePoItemTotals(items);
    const userId = await this.currentUserId(tenantId);

    const invoice = await billTransaction(this.prisma, async (tx) => {
      if (eInvoice) {
        await claimReceiptForNewBill(tx, tenantId, data, eInvoice);
      } else {
        await this.assertVendorInvoiceNumberUnique(
          tx,
          tenantId,
          data.vendorId,
          data.vendorInvoiceNumber,
        );
      }
      // Sorted like the goods receipt does, so the two cannot deadlock (AUT-4880).
      await lockPurchaseOrderItems(tx, tenantId, [...poItemTotals.keys()]);
      await this.validateAndGetPoItems(
        tx,
        tenantId,
        data.vendorId,
        poItemTotals,
        legalEntityId,
      );
      await assertVehicleLinesFit(
        tx,
        tenantId,
        { vendorId: data.vendorId, legalEntityId },
        items,
      );

      const { linesData, totalAmount } = calculateLineAmounts(
        withCostTypes(items, vendor.default_cost_type),
        tenantId,
        taxPolicy,
      );

      const created = await tx.purchaseInvoice.create({
        data: {
          tenant_id: tenantId,
          vendor_id: data.vendorId,
          legal_entity_id: legalEntityId,
          vendor_invoice_number: data.vendorInvoiceNumber,
          vendor_invoice_number_normalized: normalizeVendorInvoiceNumber(
            data.vendorInvoiceNumber,
          ),
          invoice_date: new Date(data.invoiceDate),
          posting_date: savedPostingDate(
            data.postingDate,
            null,
            new Date(data.invoiceDate),
          ),
          due_date: new Date(data.dueDate),
          ...skontoSnapshot(data),
          status: PurchaseInvoiceStatus.DRAFT,
          total_amount: totalAmount,
          document_total: data.documentTotal ?? null,
          supplier_e_invoice_receipt_id: eInvoice?.receiptId ?? null,
          created_by_user_id: userId ?? null,
          lines: {
            create: linesData,
          },
        },
        include: {
          lines: true,
        },
      });
      await recordPurchaseCreateAudit(tx, 'PurchaseInvoice', [created]);

      const poItemsToUpdate = Array.from(poItemTotals.entries());
      await this.adjustPoItemInvoicedQuantities(
        tx,
        tenantId,
        poItemsToUpdate,
        'increment',
      );
      await eInvoice?.onCreated?.(tx, created.id);

      return created;
    });

    return omitDocumentStorage(invoice);
  }

  async update(id: string, updateDto: UpdatePurchaseInvoiceDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const { items, expectedRevision, ...data } = updateDto;
    assertPurchaseInvoiceInput(updateDto);
    await this.assertInvoiceDatePlausible(tenantId, data.invoiceDate);

    const vendor = await this.assertVendorExists(tenantId, data.vendorId);
    const requestedLegalEntityId = data.legalEntityId
      ? await this.resolveLegalEntityId(
          tenantId,
          data.legalEntityId,
          await this.activeSiteCountry(tenantId),
        )
      : null;
    const taxPolicy = await this.resolveTaxPolicy(tenantId);
    const poItemTotals = aggregatePoItemTotals(items);

    const authorized = await this.authorizedLegalEntityIds(tenantId);
    const legalEntityScope = purchaseLegalEntityWhere(authorized);

    const updatedInvoice = await billTransaction(this.prisma, async (tx) => {
      const target = await tx.purchaseInvoice.findFirst({
        where: { id, tenant_id: tenantId, ...legalEntityScope },
        select: { id: true },
      });
      if (!target) throw new NotFoundException('Invoice not found');

      // Atomic lock: only a DRAFT at the revision the caller loaded (AUT-3259).
      if (!(await claimDraftRevision(tx, tenantId, id, expectedRevision))) {
        throw new BadRequestException(
          'Invoice not found or no longer in DRAFT status',
        );
      }

      const existingInvoice = await tx.purchaseInvoice.findFirst({
        where: { id, tenant_id: tenantId, ...legalEntityScope },
        include: {
          lines: true,
          legal_entity: { select: { country_iso: true } },
          supplier_e_invoice_receipt: { select: { legal_entity_id: true } },
        },
      });

      if (!existingInvoice) throw new NotFoundException('Invoice not found');
      const receipt = existingInvoice.supplier_e_invoice_receipt;
      assertEInvoiceHead(existingInvoice, data);
      assertEInvoiceCompany(receipt, requestedLegalEntityId);
      // The lines are priced with the rates of the active site's country; they
      // must not be saved under a legal entity of another country.
      if (
        !requestedLegalEntityId &&
        existingInvoice.legal_entity &&
        existingInvoice.legal_entity.country_iso !==
          (await this.activeSiteCountry(tenantId))
      ) {
        throw new BadRequestException(
          'Switch to a site of the legal entity of this bill to edit it.',
        );
      }

      await this.assertVendorInvoiceNumberUnique(
        tx,
        tenantId,
        data.vendorId,
        data.vendorInvoiceNumber,
        id,
      );

      // 1. Rollback old quantity_invoiced
      const rollbackItems: Array<[string, number]> = existingInvoice.lines
        .filter((l) => l.purchase_order_item_id)
        .map((l) => [l.purchase_order_item_id as string, Number(l.quantity)]);
      if (receipt) {
        const known = new Set(rollbackItems.map(([poItemId]) => poItemId));
        await this.assertOrderItemsAuthorized(
          tx,
          tenantId,
          [...poItemTotals.keys()].filter((poItemId) => !known.has(poItemId)),
        );
      }
      // Old and new items in one sorted lock, like a goods receipt, so the two cannot deadlock (AUT-4880).
      await lockPurchaseOrderItems(tx, tenantId, [
        ...rollbackItems.map(([poItemId]) => poItemId),
        ...poItemTotals.keys(),
      ]);
      await this.adjustPoItemInvoicedQuantities(
        tx,
        tenantId,
        rollbackItems,
        'decrement',
      );

      // 2. Validate the linked order lines and cars
      const legalEntityId =
        requestedLegalEntityId ?? existingInvoice.legal_entity_id;
      await this.validateAndGetPoItems(
        tx,
        tenantId,
        data.vendorId,
        poItemTotals,
        legalEntityId,
      );
      await assertVehicleLinesFit(
        tx,
        tenantId,
        { vendorId: data.vendorId, legalEntityId },
        items,
      );

      // 3. Clear existing lines
      await tx.purchaseInvoiceLine.deleteMany({
        where: { purchase_invoice_id: id },
      });

      // 4. Update invoice header and create new lines
      const { linesData, totalAmount } = calculateLineAmounts(
        replacementLineItems(
          carryOverEInvoiceLines(items, existingInvoice.lines),
          existingInvoice,
          vendor,
        ),
        tenantId,
        taxPolicy,
      );

      await tx.purchaseInvoice.updateMany({
        where: { id, tenant_id: tenantId },
        data: {
          vendor_id: data.vendorId,
          ...(requestedLegalEntityId
            ? { legal_entity_id: requestedLegalEntityId }
            : {}),
          vendor_invoice_number: data.vendorInvoiceNumber,
          vendor_invoice_number_normalized: normalizeVendorInvoiceNumber(
            data.vendorInvoiceNumber,
          ),
          invoice_date: new Date(data.invoiceDate),
          posting_date: savedPostingDate(
            data.postingDate,
            existingInvoice.posting_date,
            new Date(data.invoiceDate),
          ),
          due_date: new Date(data.dueDate),
          ...skontoSnapshot(data),
          total_amount: totalAmount,
          // The total of a bill with an e-invoice is the one in the file.
          ...(data.documentTotal !== undefined && !receipt
            ? { document_total: data.documentTotal }
            : {}),
        },
      });

      if (linesData.length > 0) {
        await tx.purchaseInvoiceLine.createMany({
          data: linesData.map((line) => ({
            ...line,
            purchase_invoice_id: id,
          })),
        });
      }

      const updated = await tx.purchaseInvoice.findFirst({
        where: { id, tenant_id: tenantId },
        include: {
          lines: {
            include: {
              purchase_order_item: {
                include: {
                  purchase_order: true,
                },
              },
            },
          },
        },
      });

      if (!updated) {
        throw new NotFoundException('Invoice not found');
      }

      // 5. Apply new quantity_invoiced
      const newPoItemsToUpdate = Array.from(poItemTotals.entries());
      await this.adjustPoItemInvoicedQuantities(
        tx,
        tenantId,
        newPoItemsToUpdate,
        'increment',
      );

      return updated;
    });

    return omitDocumentStorage(updatedInvoice);
  }

  /**
   * AUT-2882: sets the legal entity of a bill, also after posting, as long as no
   * export run contains it and it is not cancelled.
   */
  async assignLegalEntity(id: string, legalEntityId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    const invoice = await this.prisma.purchaseInvoice.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        ...purchaseLegalEntityWhere(authorized),
      },
      select: {
        status: true,
        legal_entity: { select: { country_iso: true } },
        supplier_e_invoice_receipt_id: true,
        supplier_e_invoice_receipt: { select: { legal_entity_id: true } },
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    if (invoice.status === PurchaseInvoiceStatus.CANCELLED) {
      throw new BadRequestException(
        'The legal entity of a cancelled bill cannot be changed.',
      );
    }
    const exported = await this.prisma.accountingExport.findFirst({
      where: {
        tenant_id: tenantId,
        withdrawn_at: null,
        document_manifest: { array_contains: [{ id }] },
      },
      select: { id: true },
    });
    if (exported) {
      throw new ConflictException(
        'The bill is already part of an accounting export.',
      );
    }
    // The rates of the bill were checked for the country of its entity, else of the active site.
    const entityId = await this.resolveLegalEntityId(
      tenantId,
      legalEntityId,
      invoice.legal_entity?.country_iso ??
        (await this.activeSiteCountry(tenantId)),
    );
    assertEInvoiceCompany(invoice.supplier_e_invoice_receipt, entityId);
    // AUT-4592: only a draft is checked. A posted mixed bill keeps its lines, and without a company it
    // blocks the accounting export of every company until it gets one.
    if (invoice.status === PurchaseInvoiceStatus.DRAFT) {
      await assertStoredLinesOfBillCompany(this.prisma, tenantId, id, entityId);
    }
    // A car is booked in the company that received it, also on a posted bill.
    await assertVehiclesOfCompany(this.prisma, tenantId, id, entityId);
    const assigned = await this.prisma.purchaseInvoice.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        // An e-invoice attached meanwhile fixes the company.
        supplier_e_invoice_receipt_id: invoice.supplier_e_invoice_receipt_id,
      },
      data: { legal_entity_id: entityId },
    });
    if (assigned.count === 0) {
      throw new ConflictException({
        code: PURCHASE_INVOICE_STALE_CODE,
        message: 'The bill was changed in the meantime. Reload it.',
      });
    }
    return this.findOne(id);
  }

  private async currentUserId(tenantId: string): Promise<string | undefined> {
    const user = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    return user?.id;
  }

  async post(id: string, dto: PostPurchaseInvoiceDto = {}) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    await this.lifecycleService.post(
      tenantId,
      id,
      dto.acknowledgeTotalDifference === true,
      dto.differences,
      dto.roundToDocumentTotal === true,
      await this.currentUserId(tenantId),
      new Date(),
      dto.totalDifferenceReason,
      authorized,
    );

    return this.findOne(id);
  }

  async cancel(id: string, reason: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const [userId, authorized] = await Promise.all([
      this.currentUserId(tenantId),
      this.authorizedLegalEntityIds(tenantId),
    ]);
    await this.lifecycleService.cancel(
      tenantId,
      userId,
      id,
      reason,
      undefined,
      authorized,
    );
    return this.afterPaymentChange(tenantId, id);
  }

  /** AUT-4594: a wrong draft goes back to the supplier with a reason. */
  async returnToVendor(id: string, reason: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const [userId, authorized] = await Promise.all([
      this.currentUserId(tenantId),
      this.authorizedLegalEntityIds(tenantId),
    ]);
    await this.lifecycleService.returnToVendor(
      tenantId,
      userId,
      id,
      reason,
      undefined,
      authorized,
    );
    return this.findOne(id);
  }

  /** AUT-2878: counter-entry in an open fiscal period reversing a posted/paid bill. */
  async createCounterEntry(
    id: string,
    dto: { invoiceDate: string; reason: string },
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    const created = await this.lifecycleService.createCounterEntry(
      tenantId,
      id,
      dto.invoiceDate,
      dto.reason,
      undefined,
      await this.currentUserId(tenantId),
      authorized,
    );
    return this.findOne(created.id);
  }

  /** New DRAFT with head and lines of a cancelled bill, for the corrected re-entry (AUT-1539). */
  async copyAsDraft(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    const source = await this.prisma.purchaseInvoice.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        ...purchaseLegalEntityWhere(authorized),
      },
      include: {
        lines: true,
        supplier_e_invoice_receipt: { select: { legal_entity_id: true } },
        reversals: {
          where: { status: { not: PurchaseInvoiceStatus.CANCELLED } },
          select: { invoice_date: true },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!source) throw new NotFoundException('Invoice not found');
    // A bill reversed by a counter-entry (AUT-2878) is re-entered like a cancelled one, dated in the open month.
    const counterEntryDate = source.reversals[0]?.invoice_date;
    if (
      source.status !== PurchaseInvoiceStatus.CANCELLED &&
      !counterEntryDate
    ) {
      throw new BadRequestException({
        code: PURCHASE_INVOICE_CANCEL_ERROR_CODES.NOT_COPYABLE,
        message: 'Only cancelled bills can be copied as a draft.',
      });
    }
    const invoiceDate = counterEntryDate ?? source.invoice_date;
    const dueDate =
      source.due_date < invoiceDate ? invoiceDate : source.due_date;
    // A bill with an e-invoice belongs to the company that received it.
    const legalEntityId =
      source.supplier_e_invoice_receipt?.legal_entity_id ??
      source.legal_entity_id;
    const receiptId = source.supplier_e_invoice_receipt_id;
    // A car cancelled or billed meanwhile cannot be linked again; the rest is still copied.
    const linkable = new Set(
      (
        await loadLinkablePurchases(
          this.prisma,
          tenantId,
          { vendorId: source.vendor_id, legalEntityId },
          source.lines.flatMap((line) => line.vehicle_purchase_id ?? []),
        )
      ).map((purchase) => purchase.id),
    );
    const copy: CreatePurchaseInvoiceDto = {
      vendorId: source.vendor_id,
      ...(legalEntityId ? { legalEntityId } : {}),
      vendorInvoiceNumber: source.vendor_invoice_number,
      invoiceDate: invoiceDate.toISOString().slice(0, 10),
      dueDate: dueDate.toISOString(),
      skontoDeadline: source.skonto_deadline?.toISOString(),
      skontoPercent: source.skonto_percent?.toNumber(),
      documentTotal: source.document_total
        ? Number(source.document_total)
        : null,
      // The rounding line is added again when the copy is posted.
      items: source.lines
        .filter((line) => !line.is_rounding)
        .map((line) => ({
          ...(line.purchase_order_item_id
            ? { purchaseOrderItemId: line.purchase_order_item_id }
            : {}),
          vehiclePurchaseId: linkable.has(line.vehicle_purchase_id ?? '')
            ? line.vehicle_purchase_id
            : null,
          description: line.description,
          quantity: Number(line.quantity),
          unitPrice: Number(line.unit_price),
          // Legacy IG/RC lines may still carry a rate; the draft must satisfy the 0 % rule.
          taxRate:
            line.tax_code === PurchaseTaxCode.DOMESTIC
              ? Number(line.tax_rate)
              : 0,
          taxCode: line.tax_code,
          exportTaxRate:
            line.export_tax_rate != null ? Number(line.export_tax_rate) : null,
          costType: line.cost_type,
          eInvoiceLineNo: line.e_invoice_line_no ?? undefined,
          assignmentOpen: line.assignment_open,
        })),
    };
    return this.create(copy, {
      keepInvoiceDate: true,
      // Fails when another active bill has the e-invoice by now.
      ...(receiptId
        ? { eInvoice: { receiptId, sameSellerVendorIds: [] } }
        : {}),
    });
  }

  async pay(id: string, dto: RecordPurchaseInvoicePaymentDto = {}) {
    const tenantId = await this.tenantContext.getTenantId();
    const [userId, authorized] = await Promise.all([
      this.currentUserId(tenantId),
      this.authorizedLegalEntityIds(tenantId),
    ]);
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    const canOverrideSkonto = legacyAccessOfRole(role).permissions.has(
      'purchase.invoice.skonto_override',
    );
    await this.paymentService.record(
      tenantId,
      userId,
      id,
      dto,
      canOverrideSkonto,
      undefined,
      authorized,
    );
    return this.afterPaymentChange(tenantId, id);
  }

  async cancelPayment(
    id: string,
    paymentId: string,
    reason: string | undefined,
    cancelledOn?: string,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const [userId, authorized] = await Promise.all([
      this.currentUserId(tenantId),
      this.authorizedLegalEntityIds(tenantId),
    ]);
    await this.paymentService.cancel(
      tenantId,
      userId,
      id,
      paymentId,
      reason,
      cancelledOn,
      undefined,
      authorized,
    );
    return this.afterPaymentChange(tenantId, id);
  }

  private async afterPaymentChange(tenantId: string, id: string) {
    return this.findOne(id);
  }

  async remove(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    const result = await this.lifecycleService.remove(tenantId, id, authorized);

    return result;
  }

  async removeLine(
    invoiceId: string,
    lineId: string,
    expectedRevision?: number,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    const result = await this.lifecycleService.removeLine(
      tenantId,
      invoiceId,
      lineId,
      expectedRevision,
      authorized,
    );

    return result;
  }

  /** Open, overdue, due-soon and Skonto sums of posted bills, aggregated inside the tenant (AUT-1531, AUT-2767). */
  async summary(filters: { vendorId?: string; search?: string }) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    const rows = await this.prisma.purchaseInvoice.findMany({
      where: {
        AND: [
          buildPurchaseInvoiceListWhere(tenantId, {
            ...filters,
            status: PurchaseInvoiceStatus.POSTED,
          }),
          purchaseLegalEntityWhere(authorized),
        ],
      },
      select: {
        total_amount: true,
        due_date: true,
        skonto_deadline: true,
        payments: {
          where: { cancelled_at: null },
          select: { amount: true, discount_amount: true },
        },
        holds: UNRELEASED_HOLD,
      },
    });
    return summarizePurchaseInvoices(rows, new Date());
  }

  async findAll(
    vendorId?: string,
    status?: PurchaseInvoiceStatus,
    page: number = 1,
    pageSize: number = 50,
    sortBy: string = 'due_date',
    order: 'asc' | 'desc' = 'asc',
    search?: string,
    due?: PurchaseInvoiceDueFilter,
    document?: PurchaseInvoiceDocumentFilter,
    hold?: PurchaseInvoiceHoldFilter,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    assertValidPurchaseInvoiceDue(due);
    const direction = order === 'desc' ? 'desc' : 'asc';
    const orderBy =
      sortBy === SKONTO_DEADLINE_SORT
        ? null
        : purchaseInvoiceOffsetOrderBy(sortBy, direction);
    const skip = (page - 1) * pageSize;

    const where = {
      AND: [
        buildPurchaseInvoiceListWhere(tenantId, {
          vendorId,
          status,
          search,
          due,
          document,
          hold,
        }),
        purchaseLegalEntityWhere(authorized),
      ],
    };
    const [data, total] = await fetchPurchaseInvoiceOffsetRows(this.prisma, {
      tenantId,
      where,
      orderBy,
      due,
      sortBy,
      order: direction,
      skip,
      take: pageSize,
    });

    const pageCount = Math.ceil(total / pageSize);

    return {
      data: data.map((row) => toPurchaseInvoiceListRow(row)),
      meta: {
        total,
        page,
        pageSize,
        pageCount,
      },
    };
  }

  async findOne(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    const invoice = await this.prisma.purchaseInvoice.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        ...purchaseLegalEntityWhere(authorized),
      },
      include: {
        vendor: true,
        created_by_user: { select: HISTORY_USER_SELECT },
        posted_by_user: { select: HISTORY_USER_SELECT },
        cancelled_by_user: { select: HISTORY_USER_SELECT },
        reverses_invoice: {
          select: {
            id: true,
            invoice_number: true,
            vendor_invoice_number: true,
            invoice_date: true,
          },
        },
        reversals: {
          where: { status: { not: PurchaseInvoiceStatus.CANCELLED } },
          select: {
            id: true,
            invoice_number: true,
            vendor_invoice_number: true,
            invoice_date: true,
          },
          orderBy: { createdAt: 'asc' },
        },
        lines: {
          include: {
            purchase_order_item: {
              include: {
                purchase_order: true,
                purchase_invoice_lines: BILLED_LINES_SELECT,
              },
            },
            vehicle_purchase: LINE_VEHICLE_SELECT,
          },
          // Lines of an e-invoice in the order of the file.
          orderBy: [
            { e_invoice_line_no: { sort: 'asc', nulls: 'last' } },
            { createdAt: 'asc' },
          ],
        },
        supplier_e_invoice_receipt: {
          select: { grand_total: true, content: true },
        },
        vendorCreditNotes: { select: { total_amount: true, createdAt: true } },
        holds: {
          include: {
            created_by_user: { select: HISTORY_USER_SELECT },
            released_by_user: { select: HISTORY_USER_SELECT },
          },
          orderBy: { created_at: 'asc' },
        },
        payments: {
          include: {
            vendor_credit_note: {
              select: { credit_number: true, purchase_invoice_id: true },
            },
            recorded_by_user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            },
            cancelled_by_user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    const reversed = invoice.reverses_invoice_id || invoice.reversals.length;
    const open = reversed
      ? new Decimal(0)
      : openAmount(invoice.total_amount, invoice.payments);
    const detail = await withLateDocumentActor(
      this.prisma,
      tenantId,
      toDetailWithDocument(
        withPaymentSummary(
          toBilledGoodsDetail(withEInvoiceDetail(invoice)),
          invoice.payments,
        ),
      ),
    );
    return { ...detail, ...holdDetail(invoice, open) };
  }
}
