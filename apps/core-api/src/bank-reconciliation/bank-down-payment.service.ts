import { Injectable } from '@nestjs/common';
import {
  SalesOrderStatus,
  VehicleSaleStatus,
  WorkshopOrderStatus,
} from '@prisma/client';
import { SALES_ORDER_CLOSED_STATUSES } from '../sales/helpers/sales-order-cancel.helpers.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DownPaymentsService } from '../down-payments/down-payments.service.js';
import { ordersPaidByWhere } from '../invoices/payer/order-payer.js';
import type { DownPaymentSourceDto } from '../down-payments/dto/down-payment.dto.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BankAllocationService } from './bank-allocation.service.js';
import { isAllocatableCredit } from './bank-outstanding.js';
import {
  assertBankVersion,
  bankMatchConflict,
} from './bank-matching.errors.js';
import {
  bankVersionOf,
  type BankCustomerOrderDto,
  type BankCustomerOrdersDto,
  type BankDownPaymentDto,
  type BankTransactionActionDto,
} from './bank-matching.dto.js';
import { loadBankAccess, loadBankTransaction } from './bank-matching.query.js';

/**
 * AUT-2925: customer money for a known order. The down payment invoice (AUT-3338) is issued for the received amount
 * and the transfer is allocated to it, so the tax arises with the receipt.
 */
@Injectable()
export class BankDownPaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly downPayments: DownPaymentsService,
    private readonly allocations: BankAllocationService,
  ) {}

  /** Orders of the customer that can still take a down payment. */
  async customerOrders(customerId: string): Promise<BankCustomerOrdersDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const { siteIds } = await loadBankAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const newest = { orderBy: { createdAt: 'desc' as const }, take: 25 };
    const [salesOrders, workshopOrders, vehicleSales] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where: {
          invoice_only: false,
          tenant_id: tenantId,
          site_id: { in: siteIds },
          // AUT-3337: the down payment invoice goes to the payer, so the order is theirs.
          ...ordersPaidByWhere(customerId),
          status: {
            notIn: [
              ...SALES_ORDER_CLOSED_STATUSES,
              SalesOrderStatus.QUOTE,
              SalesOrderStatus.DELIVERED,
            ],
          },
        },
        select: { id: true, order_number: true },
        ...newest,
      }),
      this.prisma.workshopOrder.findMany({
        where: {
          tenant_id: tenantId,
          site_id: { in: siteIds },
          OR: [
            { bill_to_customer_id: customerId },
            { bill_to_customer_id: null, customer_id: customerId },
          ],
          status: {
            notIn: [
              WorkshopOrderStatus.INVOICED,
              WorkshopOrderStatus.CANCELLED,
            ],
          },
        },
        select: { id: true, order_number: true },
        ...newest,
      }),
      this.prisma.vehicleSale.findMany({
        where: {
          tenant_id: tenantId,
          site_id: { in: siteIds },
          customer_id: customerId,
          status: VehicleSaleStatus.DRAFT,
        },
        select: {
          id: true,
          vehicle: { select: { make: true, model: true, plate: true } },
        },
        ...newest,
      }),
    ]);
    const items: BankCustomerOrderDto[] = [
      ...salesOrders.map((order) => ({
        id: order.id,
        kind: 'SALES_ORDER' as const,
        label: order.order_number,
      })),
      ...workshopOrders.map((order) => ({
        id: order.id,
        kind: 'WORKSHOP_ORDER' as const,
        label: order.order_number,
      })),
      ...vehicleSales.map((sale) => ({
        id: sale.id,
        kind: 'VEHICLE_SALE' as const,
        label: [sale.vehicle.make, sale.vehicle.model, sale.vehicle.plate]
          .filter(Boolean)
          .join(' '),
      })),
    ];
    return { items };
  }

  async createAndAllocate(
    id: string,
    dto: BankDownPaymentDto,
  ): Promise<BankTransactionActionDto> {
    await this.assertOpenCredit(id, dto);
    // The invoice is committed on its own: everything the allocation would refuse is checked first.
    await this.allocations.assertBookable(id);
    const amount = await this.transferAmount(id);
    const source = {
      salesOrderId: dto.salesOrderId,
      workshopOrderId: dto.workshopOrderId,
      vehicleSaleId: dto.vehicleSaleId,
    };
    const invoiceId =
      (await this.unpaidDownPayment(source, amount)) ??
      (await this.downPayments.create({ ...source, amount })).invoiceId;
    return this.allocations.confirm(id, {
      expectedVersion: bankVersionOf(dto),
      invoiceId,
    });
  }

  /**
   * An untouched down payment invoice of this order over this amount is what the money pays. A retry after a failed
   * allocation therefore never issues a second one.
   */
  private async unpaidDownPayment(
    source: DownPaymentSourceDto,
    amount: number,
  ): Promise<string | undefined> {
    const tenantId = await this.tenantContext.getTenantId();
    const { items } = await this.downPayments.list(source);
    for (const item of items) {
      if (item.status !== 'OPEN' || Number(item.gross) !== amount) continue;
      const payments = await this.prisma.payment.count({
        where: {
          tenant_id: tenantId,
          invoice_id: item.invoiceId,
          status: 'SETTLED',
        },
      });
      if (!payments) return item.invoiceId;
    }
    return undefined;
  }

  /** Checked before the invoice is issued, so a stale screen leaves no invoice behind. */
  private async assertOpenCredit(id: string, dto: BankDownPaymentDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const access = await loadBankAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const transfer = await loadBankTransaction(
      this.prisma,
      tenantId,
      id,
      access.legalEntityIds,
    );
    assertBankVersion(transfer.version, bankVersionOf(dto));
    const order = await this.orderSite(tenantId, dto, access.siteIds);
    if (
      transfer.status !== 'UNMATCHED' ||
      transfer.currency !== 'EUR' ||
      !isAllocatableCredit(transfer) ||
      order?.legal_entity_id !== transfer.legal_entity_id ||
      (await this.prisma.payment.count({
        where: {
          tenant_id: tenantId,
          bank_transaction_id: id,
          status: 'SETTLED',
        },
      }))
    ) {
      throw bankMatchConflict();
    }
  }

  private async orderSite(
    tenantId: string,
    dto: BankDownPaymentDto,
    siteIds: string[],
  ) {
    const select = { site: { select: { legal_entity_id: true } } };
    let order: { site: { legal_entity_id: string } | null } | null = null;
    if (dto.salesOrderId) {
      order = await this.prisma.salesOrder.findFirst({
        where: {
          tenant_id: tenantId,
          site_id: { in: siteIds },
          id: dto.salesOrderId,
        },
        select,
      });
    } else if (dto.workshopOrderId) {
      order = await this.prisma.workshopOrder.findFirst({
        where: {
          tenant_id: tenantId,
          site_id: { in: siteIds },
          id: dto.workshopOrderId,
        },
        select,
      });
    } else if (dto.vehicleSaleId) {
      order = await this.prisma.vehicleSale.findFirst({
        where: {
          tenant_id: tenantId,
          site_id: { in: siteIds },
          id: dto.vehicleSaleId,
        },
        select,
      });
    }
    return order?.site;
  }

  private async transferAmount(id: string): Promise<number> {
    const tenantId = await this.tenantContext.getTenantId();
    const access = await loadBankAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const transfer = await loadBankTransaction(
      this.prisma,
      tenantId,
      id,
      access.legalEntityIds,
    );
    return transfer.amount.toNumber();
  }
}
