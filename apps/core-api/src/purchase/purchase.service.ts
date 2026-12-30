import type { ReceiptIntake } from './supplier-return/supplier-return-receipt.service.js';
import type { AgentPolicyEvaluateContext } from '../agent-policy/agent-policy.types.js';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export type PurchaseOrderWithRelations = Prisma.PurchaseOrderGetPayload<{
  include: { vendor: true; items: true };
}>;

export interface PaginatedPurchaseOrderResult {
  data: PurchaseOrderWithRelations[];
  total: number;
}

export type PurchaseOrderItemInput = {
  catalogItemId: string;
  quantity: number;
  unitCost?: number;
};

import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';

export type ReceivedItemInput = {
  itemId: string;
  quantity: number;
  locationId?: string;
  overDelivery?: 'ACCEPT' | 'REJECT';
};

import { SiteContextService } from '../site/site-context.service.js';
import { PurchaseReceiptService } from './purchase-receipt.service.js';
import {
  correctReceiptDocument,
  listReceiptDocuments,
  type ReceiptCorrectionInput,
  type ReceiptDocumentInput,
} from './purchase-receipt-document.helpers.js';
import { UpdatePurchaseOrderDto } from './dto/update-purchase-order.dto.js';
import { resolvePurchaseOrderListSearch } from './purchase-order-search-list.js';
import * as helpers from './purchase-order.helpers.js';
import { executeCancelPurchaseOrder } from './purchase-order-cancel.helpers.js';
import {
  PurchaseProposeDraftService,
  type PurchaseProposeDraftResult,
} from './purchase-propose-draft.service.js';

@Injectable()
export class PurchaseService {
  private readonly prisma: PrismaService;
  private readonly tenantContext: TenantContextService;
  private readonly siteContext: SiteContextService;
  private readonly receiptService: PurchaseReceiptService;
  private readonly proposeDraft: PurchaseProposeDraftService;

  constructor(
    prisma: PrismaService,
    tenantContext: TenantContextService,
    siteContext: SiteContextService,
    receiptService: PurchaseReceiptService,
    proposeDraft: PurchaseProposeDraftService,
  ) {
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.siteContext = siteContext;
    this.receiptService = receiptService;
    this.proposeDraft = proposeDraft;
  }

  applyProposedPurchaseOrderDraft(
    input: unknown,
    executionContext?: Record<string, unknown>,
  ): Promise<PurchaseProposeDraftResult> {
    return this.proposeDraft.applyDraft(input, executionContext);
  }

  buildProposedPurchaseOrderPolicyContext(
    input: unknown,
  ): Promise<AgentPolicyEvaluateContext> {
    return this.proposeDraft.buildPolicyContext(input);
  }

  buildProposedPurchaseOrderExecutionContext(): Promise<
    Record<string, unknown>
  > {
    return this.proposeDraft.buildExecutionContext();
  }

  async createPurchaseOrder(
    vendorId: string,
    items: PurchaseOrderItemInput[],
    confirmOtherBrands?: boolean,
  ) {
    const scope = await this.getScope();
    return helpers.executeCreatePurchaseOrder(
      this.prisma,
      scope[0],
      scope[1],
      vendorId,
      items,
      confirmOtherBrands,
    );
  }

  async receiveItems(
    orderId: string,
    receivedItems: ReceivedItemInput[],
    warehouseRootId?: string,
    document?: ReceiptDocumentInput,
    idempotencyKey?: string,
    intake?: ReceiptIntake,
  ) {
    return this.receiptService.receiveItems(
      orderId,
      receivedItems,
      warehouseRootId,
      document,
      idempotencyKey,
      intake,
    );
  }

  async listReceipts(orderId: string) {
    const [tenantId, siteId] = await this.getScope();
    return listReceiptDocuments(this.prisma, tenantId, siteId, orderId);
  }

  async correctReceipt(
    orderId: string,
    receiptId: string,
    correction: ReceiptCorrectionInput,
  ) {
    const [tenantId, siteId] = await this.getScope();
    return correctReceiptDocument(
      this.prisma,
      tenantId,
      siteId,
      orderId,
      receiptId,
      correction,
    );
  }

  async addItemsToPurchaseOrder(
    orderId: string,
    items: { catalogItemId: string; quantity: number; unitCost?: number }[],
    confirmOtherBrands?: boolean,
  ) {
    const [tenantId, siteId] = await this.getScope();
    return helpers.executeAddItemsToPurchaseOrder(
      this.prisma,
      tenantId,
      siteId,
      orderId,
      items,
      confirmOtherBrands,
    );
  }

  async updatePurchaseOrderItem(
    orderId: string,
    itemId: string,
    updates: {
      quantity?: number;
      unitCost?: number;
      complaintForBilledGoods?: boolean;
    },
  ) {
    const [tenantId, siteId] = await this.getScope();
    return this.prisma.$transaction((tx) =>
      helpers.executeUpdatePurchaseOrderItem(
        tx,
        orderId,
        itemId,
        tenantId,
        siteId,
        updates,
      ),
    );
  }

  async deleteItemFromPurchaseOrder(
    orderId: string,
    itemId: string,
    complaintForBilledGoods = false,
  ) {
    const [tenantId, siteId] = await this.getScope();
    return this.prisma.$transaction((tx) =>
      helpers.executeDeleteItemFromPurchaseOrder(
        tx,
        orderId,
        itemId,
        tenantId,
        siteId,
        complaintForBilledGoods,
      ),
    );
  }

  async getPurchaseOrderItems(orderId: string) {
    const [tenantId, siteId] = await this.getScope();
    return helpers.executeGetPurchaseOrderItems(
      this.prisma,
      tenantId,
      siteId,
      orderId,
    );
  }

  async getPurchaseOrderItem(orderId: string, itemId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    return helpers.executeGetPurchaseOrderItem(
      this.prisma,
      tenantId,
      orderId,
      itemId,
    );
  }

  async findAll(
    params?: Prisma.PurchaseOrderFindManyArgs | string,
    search?: string,
  ): Promise<PaginatedPurchaseOrderResult> {
    const [tenantId, siteId] = await this.getScope();
    const found = await resolvePurchaseOrderListSearch(
      this.prisma,
      { tenantId, siteIds: [siteId] },
      search,
    );
    const result = await helpers.executeFindAllPurchaseOrders(
      this.prisma,
      tenantId,
      siteId,
      typeof params === 'object'
        ? { ...params, where: found.restrict(params.where ?? {}) }
        : params,
    );
    return { ...result, data: result.data.map((row) => found.annotate(row)) };
  }

  async findAllByTotal(
    params: Prisma.PurchaseOrderFindManyArgs,
    direction: 'asc' | 'desc',
    skip: number,
    take: number,
    search?: string,
  ): Promise<PaginatedPurchaseOrderResult> {
    const [tenantId, siteId] = await this.getScope();
    const found = await resolvePurchaseOrderListSearch(
      this.prisma,
      { tenantId, siteIds: [siteId] },
      search,
    );
    const result = await helpers.executeFindAllPurchaseOrdersByTotal(
      this.prisma,
      tenantId,
      siteId,
      { ...params, where: found.restrict(params.where ?? {}) },
      direction,
      skip,
      take,
    );
    return { ...result, data: result.data.map((row) => found.annotate(row)) };
  }

  async findOne(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const order = await helpers.executeFindOnePurchaseOrder(
      this.prisma,
      tenantId,
      authorizedSiteIds,
      id,
    );
    const bills = await this.prisma.purchaseInvoice.findMany({
      where: {
        tenant_id: tenantId,
        status: { not: 'CANCELLED' },
        lines: { some: { purchase_order_item: { purchase_order_id: id } } },
      },
      select: { id: true, invoice_number: true, vendor_invoice_number: true },
      orderBy: { createdAt: 'asc' },
    });
    return {
      ...order,
      invoices: bills.map((bill) => ({
        id: bill.id,
        number: bill.invoice_number ?? bill.vendor_invoice_number,
      })),
    };
  }

  async updatePurchaseOrder(id: string, dto: UpdatePurchaseOrderDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    return helpers.executeUpdatePurchaseOrder(
      this.prisma,
      this.tenantContext,
      tenantId,
      authorizedSiteIds,
      id,
      dto,
    );
  }

  async markAsSent(id: string) {
    const [tenantId, siteId] = await this.getScope();
    const orderAtRequestStart = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
      select: { id: true },
    });

    return this.prisma.$transaction((tx) =>
      helpers.executeMarkAsSent(
        tx,
        id,
        tenantId,
        siteId,
        Boolean(orderAtRequestStart),
      ),
    );
  }

  async cancel(id: string, reason: string, complaintForBilledGoods = false) {
    const [tenantId, siteId] = await this.getScope();
    return this.prisma.$transaction((tx) =>
      executeCancelPurchaseOrder(
        tx,
        id,
        tenantId,
        siteId,
        reason,
        complaintForBilledGoods,
      ),
    );
  }

  async remove(id: string) {
    const [tenantId, siteId] = await this.getScope();
    return this.prisma.$transaction((tx) =>
      helpers.executeRemovePurchaseOrder(tx, id, tenantId, siteId),
    );
  }

  private async getScope(): Promise<[string, string]> {
    return Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
  }
}
