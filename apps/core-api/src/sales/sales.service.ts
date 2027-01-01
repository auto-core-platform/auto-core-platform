import { draftSalesOrderRef } from '../invoices/invoice-payer-reference.helpers.js';
import { repriceDraftItems } from './helpers/invoice-draft-reprice.helpers.js';
import {
  ownDraftLines,
  withDraftCoreLines,
} from './helpers/sales-core-draft-lines.js';
import { EInvoiceIssuanceService } from '../e-invoice/e-invoice-issuance.service.js';
import { orderItemsBySnapshot } from './helpers/invoice-item-snapshot-order.js';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import {
  invoiceDeliveryInclude,
  withUnsentFlag,
} from './invoice-list-cursor.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { FinanceService } from '../finance/finance.service.js';
import { loadDefaultRevenueGroups } from '../finance/default-revenue-groups.helpers.js';
import type { FinalizeInvoiceDto } from './dto/finalize-invoice.dto.js';
import { CreateInvoiceDto } from './dto/create-invoice.dto.js';
import { UpdateInvoiceDraftDto } from './dto/update-invoice-draft.dto.js';
import { draftGlobalDiscount } from './helpers/invoice-draft-global-discount.helpers.js';
import { InvoiceStatus, type Prisma } from '@prisma/client';
import {
  buildInvoiceListWhere,
  findInvoiceIdsByCompactNumber,
} from './invoice-list-cursor.js';
import { InvoiceReadScopeService } from './invoice-read-scope.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { stripVehicleIdentityResolutionState } from '../vehicle/vehicle-identity.util.js';
import {
  assertCustomerBelongsToTenant,
  assertVehicleBelongsToTenant,
} from './helpers/sales-tenant-validation.helpers.js';
import { INVOICE_ITEM_LINE_ORDER } from './helpers/document-line-order.js';
import { buildFormattedInvoiceItems } from './helpers/invoice-line-items.helpers.js';
import {
  draftCustomerPaysImmediately,
  resolveDueDateUpdate,
} from './helpers/invoice-due-date.helpers.js';
import { assertInvoiceDaysInRange } from './helpers/invoice-date-plausibility.js';
import { resolveSupplyDatesUpdate } from './helpers/invoice-supply-dates.helpers.js';
import {
  lockDraftInvoice,
  reconcileDraftInvoiceItems,
  DRAFT_SALES_ORDER_SELECT,
  taxCaseResetOnCustomerChange,
} from './helpers/invoice-draft-reconciliation.helpers.js';
import {
  allowedInvoiceTaxRates,
  assertInvoiceItemsValid,
  resolveInvoiceTaxCountry,
  assertInvoiceTotalNotNegative,
} from './helpers/invoice-item-validation.helpers.js';
import { InvoiceFinalizationService } from './invoice-finalization.service.js';
import { DISCOUNT_SOURCE_INCLUDE } from '../invoices/invoice-discount-takeover.js';
import { omitInvoiceSnapshot } from '../invoices/invoice-response.mapper.js';
import { draftRecipientUidThreshold } from '../invoices/invoice-snapshot-v2.helpers.js';
import { invoiceBalanceSelect } from '../finance/receivables/invoice-balance.js';
import { invoiceNotDraft } from '../common/errors/invoice-state-errors.js';
import {
  loadInvoiceWarrantyClaims,
  warrantyClaimsSnapshot,
} from '../invoices/invoice-warranty-claims.js';

@Injectable()
export class SalesService {
  constructor(
    private prisma: PrismaService,
    private financeService: FinanceService,
    private readonly tenantContext: TenantContextService,
    private readonly invoiceFinalization: InvoiceFinalizationService,
    private readonly siteContext: SiteContextService,
    private readonly invoiceReadScope: InvoiceReadScopeService,
    private readonly eInvoiceIssuance: EInvoiceIssuanceService,
  ) {}

  createDraft(createInvoiceDto: CreateInvoiceDto): never {
    void createInvoiceDto;
    throw new BadRequestException({
      code: 'SOURCE_DOCUMENT_REQUIRED',
      message:
        'Direct source-less invoice creation is not supported. Create invoices from an eligible sales order.',
    });
  }

  async updateDraft(id: string, updateInvoiceDto: UpdateInvoiceDraftDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const existing = await this.prisma.invoice.findFirst({
      where: { id, tenant_id: tenantId, site_id: { in: authorizedSiteIds } },
      include: {
        items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
      },
    });
    if (!existing) {
      throw new NotFoundException('Invoice not found');
    }
    if (existing.status !== InvoiceStatus.DRAFT) {
      throw invoiceNotDraft();
    }
    if (existing.workshop_order_id) {
      throw new BadRequestException({
        code: 'INVOICE_WORKSHOP_DRAFT_USE_WORKSHOP_FLOW',
        message:
          'Workshop invoice drafts are changed in the workshop invoice flow.',
      });
    }

    const { items = [], expectedUpdatedAt, ...invoiceData } = updateInvoiceDto;

    if (invoiceData.customerId) {
      await assertCustomerBelongsToTenant(
        this.prisma,
        invoiceData.customerId,
        tenantId,
      );
    }

    if (invoiceData.vehicleId) {
      await assertVehicleBelongsToTenant(
        this.prisma,
        invoiceData.vehicleId,
        tenantId,
      );
    }

    assertInvoiceDaysInRange(invoiceData);
    const country = await resolveInvoiceTaxCountry(
      this.prisma,
      tenantId,
      existing,
    );
    assertInvoiceItemsValid(items, allowedInvoiceTaxRates(country));
    return this.prisma.$transaction(async (tx) => {
      const draft = await lockDraftInvoice(tx, tenantId, id);
      const own = ownDraftLines(items, draft.items);
      const repricedItems = await repriceDraftItems(
        tx,
        tenantId,
        {
          customerId: invoiceData.customerId ?? draft.customer_id,
          siteId: draft.site_id,
        },
        own.sent,
        own.matchable,
      );
      const pricedItems = await withDraftCoreLines(
        tx,
        tenantId,
        repricedItems,
        draft,
        {
          customerId: invoiceData.customerId ?? draft.customer_id,
          country,
        },
      );
      const globalDiscount = draftGlobalDiscount(updateInvoiceDto, draft);
      const { formattedItems, totalNet, totalTax, totalGross } =
        await buildFormattedInvoiceItems(tx, tenantId, pricedItems, {
          existingItems: draft.items,
          ...globalDiscount.amounts,
          workshopOrderId: draft.workshop_order_id,
          defaultRevenueGroup: (await loadDefaultRevenueGroups(tx, tenantId))
            .manual,
        });
      const discountColumns = globalDiscount.headerFor(formattedItems);
      assertInvoiceTotalNotNegative(totalGross);

      // AUT-3333: the hidden order of an invoice without an order follows its customer.
      if (invoiceData.customerId && draft.sales_order_id) {
        await tx.salesOrder.updateMany({
          where: {
            id: draft.sales_order_id,
            tenant_id: tenantId,
            invoice_only: true,
          },
          data: {
            customer_id: invoiceData.customerId,
            // AUT-4910: the number belongs to the recipient. A real order keeps its own.
            ...(invoiceData.customerId !== draft.customer_id
              ? { payer_order_number: null }
              : {}),
          },
        });
      }

      const updated = await reconcileDraftInvoiceItems(tx, {
        invoiceId: id,
        tenantId,
        headerData: {
          customer_id: invoiceData.customerId,
          ...taxCaseResetOnCustomerChange(draft, invoiceData.customerId),
          vehicle_id: invoiceData.vehicleId,
          notes: invoiceData.notes,
          internal_notes: invoiceData.internalNotes,
          ...resolveSupplyDatesUpdate(invoiceData, draft),
          ...resolveDueDateUpdate(
            invoiceData.dueDate,
            draft.date,
            undefined,
            await draftCustomerPaysImmediately(
              tx,
              tenantId,
              invoiceData.customerId ?? draft.customer_id,
              invoiceData.dueDate,
            ),
          ),
          total_net: totalNet,
          total_tax: totalTax,
          total_gross: totalGross,
          ...discountColumns,
        },
        formattedItems,
        expectedUpdatedAt,
      });
      // AUT-4910: the draft page keeps reading the order number from the save answer.
      return {
        ...updated,
        sales_order: draftSalesOrderRef(
          updated.sales_order,
          updated.customer_id,
        ),
      };
    });
  }

  async finalize(id: string, options?: FinalizeInvoiceDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const authUser = this.tenantContext.getAuthenticatedUser?.();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const invoice = await this.prisma.invoice.findFirst({
      where: { id, tenant_id: tenantId, site_id: { in: authorizedSiteIds } },
      include: { items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] } },
    });

    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    if (invoice.status !== InvoiceStatus.DRAFT) {
      throw invoiceNotDraft();
    }

    assertInvoiceItemsValid(
      invoice.items.map((item) => ({
        description: item.description,
        quantity: item.quantity,
        taxRate: item.tax_rate,
      })),
      allowedInvoiceTaxRates(
        await resolveInvoiceTaxCountry(this.prisma, tenantId, invoice),
      ),
    );
    assertInvoiceTotalNotNegative(invoice.total_gross);

    const finalized = await this.eInvoiceIssuance.run(
      this.eInvoiceIssuance.draftCandidate(tenantId, id, authorizedSiteIds),
      (preflight) =>
        this.prisma.$transaction(async (tx) =>
          this.invoiceFinalization.finalizeInTransaction(
            tx,
            tenantId,
            invoice,
            {
              override: options,
              confirmUnusualDates: options?.confirmUnusualDates,
              dropUnbilledQuantity: options?.dropUnbilledQuantity,
              payerReferenceOverrideReason:
                options?.payerReferenceOverrideReason,
              userRole: authUser?.role,
              userId: authUser?.userId,
            },
            preflight,
          ),
        ),
    );
    return omitInvoiceSnapshot(finalized);
  }

  /**
   * One bounded page of the offset list (AUT-2538): `limit` rows (validated, 1 to 100), newest first, line items only
   * in the detail view.
   */
  /** The list filter of a search (same rules as the cursor list) within the given sites. */
  private async searchedInvoices(
    tenantId: string,
    siteWhere: Prisma.InvoiceWhereInput,
    search: string,
  ): Promise<Prisma.InvoiceWhereInput> {
    const numberIds = await findInvoiceIdsByCompactNumber(
      this.prisma,
      tenantId,
      search,
    );
    const searchWhere = buildInvoiceListWhere(
      tenantId,
      { search },
      new Date(),
      [],
      numberIds,
    );
    return { tenant_id: tenantId, AND: [siteWhere, searchWhere] };
  }

  async findAll(limit: number, page: number, search?: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteWhere = await this.invoiceReadScope.siteWhere();
    const { credit_notes, payments, write_offs } =
      invoiceBalanceSelect(tenantId);
    const invoices = await this.prisma.invoice.findMany({
      where: search?.trim()
        ? await this.searchedInvoices(tenantId, siteWhere, search)
        : { tenant_id: tenantId, ...siteWhere },
      include: {
        customer: true,
        credit_notes,
        payments,
        write_offs,
        vehicle: true,
        site: { select: { name: true } },
        sales_order: { select: { order_number: true, invoice_only: true } },
        workshop_order: { select: { order_number: true } },
        ...invoiceDeliveryInclude(tenantId),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      skip: (page - 1) * limit,
    });
    return invoices.map((invoice) =>
      withUnsentFlag(omitInvoiceSnapshot(invoice)),
    );
  }

  async findOne(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteWhere = await this.invoiceReadScope.siteWhere();
    const { credit_notes, payments, write_offs } =
      invoiceBalanceSelect(tenantId);
    const invoice = await this.prisma.invoice.findFirst({
      where: { id, tenant_id: tenantId, ...siteWhere },
      include: {
        customer: true,
        items: {
          orderBy: [...INVOICE_ITEM_LINE_ORDER],
          include: { catalog_item: { select: { sku: true } } },
        },
        vehicle: true,
        site: { select: { name: true } },
        // AUT-3337: the draft names the ordering customer when someone else is billed.
        sales_order: { select: DRAFT_SALES_ORDER_SELECT },
        workshop_order: { select: { order_number: true } },
        eInvoiceDocument: { select: { id: true } },
        ...DISCOUNT_SOURCE_INCLUDE,
        credit_notes,
        payments,
        write_offs,
        legal_entity: {
          select: {
            country_iso: true,
            payment_terms_days: true,
            payment_terms_text: true,
          },
        },
      },
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice with ID ${id} not found`);
    }
    const { eInvoiceDocument, ...ordered } = orderItemsBySnapshot(invoice);
    const taxCountry = await resolveInvoiceTaxCountry(
      this.prisma,
      tenantId,
      invoice,
    );
    const warrantyClaims = await loadInvoiceWarrantyClaims(
      this.prisma,
      tenantId,
      invoice,
    );
    return omitInvoiceSnapshot({
      ...ordered,
      ...warrantyClaimsSnapshot(warrantyClaims),
      sales_order: draftSalesOrderRef(invoice.sales_order, invoice.customer_id),
      // AUT-4300: only a structured document has an e-invoice to show.
      has_e_invoice: Boolean(eInvoiceDocument),
      // Part number of the catalog item, shown once next to the name-only description (AUT-1636).
      items: orderItemsBySnapshot(invoice).items.map(
        ({ catalog_item, ...item }) => ({
          ...item,
          sku: catalog_item?.sku ?? null,
        }),
      ),
      allowed_tax_rates: [...allowedInvoiceTaxRates(taxCountry)],
      ...draftRecipientUidThreshold(invoice.status, taxCountry),
      vehicle: invoice.vehicle
        ? stripVehicleIdentityResolutionState(invoice.vehicle)
        : invoice.vehicle,
    });
  }
}
