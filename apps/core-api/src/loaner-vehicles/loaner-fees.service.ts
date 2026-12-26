import { Inject, Injectable } from '@nestjs/common';
import { CostBearer, Prisma, SalesOrderStatus } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { resolveSalesOrderTaxPolicy } from '../sales/helpers/sales-order-update.helpers.js';
import { convertGrossUnitPriceToNet } from '../invoices/invoice-snapshot-v2.js';
import { loanerFeePayerOf } from '../invoices/payer/who-pays.js';
import { canReadCustomerData } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SalesOrderService } from '../sales/sales-order/sales-order.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  LOANER_FEE_DESCRIPTION,
  loadLoanerFeeVatRate,
} from '../workshop/workshop-loaner-fee.helpers.js';
import { getLoanerNow } from './loaner-clock.js';
import { buildOpenLoanerFeeWhere } from './loaner-fee.helpers.js';
import { LoanerVehiclesAuthorization } from './loaner-vehicles.authorization.js';
import {
  formatLoanerPeriodBound,
  loanerFeeNotCustomerBorneException,
  loanerFeeNotOpenException,
} from './loaner.errors.js';
import { mapLoanerBooking } from './loaner.mapper.js';

const FEE_INCLUDE = {
  customer: {
    select: {
      id: true,
      first_name: true,
      last_name: true,
      company_name: true,
    },
  },
  loaner_vehicle: {
    select: { id: true, display_name: true, site_id: true },
  },
  workshop_order: { select: { id: true, order_number: true } },
  fee_sales_order: { select: { id: true, status: true } },
} as const;

/** The loaner cost that did not go onto a workshop order: list it, invoice it once, or waive it. */
const LOANER_FEE_CREDIT_REASON =
  'Automatic: loaner fee for a use that already happened';

@Injectable()
export class LoanerFeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly authorization: LoanerVehiclesAuthorization,
    private readonly salesOrders: SalesOrderService,
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  private scope() {
    return Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
  }

  async listOpen() {
    this.authorization.assertReadAccess();
    const [tenantId, siteId] = await this.scope();
    const canReadCustomer = await canReadCustomerData(
      this.tenantContext,
      this.permissionResolver,
    );
    const rows = await this.prisma.loanerBooking.findMany({
      where: buildOpenLoanerFeeWhere(tenantId, siteId),
      include: FEE_INCLUDE,
      orderBy: [{ returned_at: 'asc' }],
    });
    return {
      data: rows.map((row) => ({
        booking: mapLoanerBooking(row, canReadCustomer),
        ...(canReadCustomer && {
          amountCents:
            (row.fee_quantity_days ?? 0) * (row.fee_unit_price_cents ?? 0),
        }),
        costBearer: row.fee_cost_bearer ?? CostBearer.CUSTOMER,
      })),
    };
  }

  private async findOpenOrThrow(tenantId: string, siteId: string, id: string) {
    const row = await this.prisma.loanerBooking.findFirst({
      where: { ...buildOpenLoanerFeeWhere(tenantId, siteId), id },
      include: FEE_INCLUDE,
    });
    if (!row) throw loanerFeeNotOpenException();
    return row;
  }

  /** One click: a counter-sale order with the loaner line and its invoice draft. A booking has at most one. */
  async createInvoice(id: string): Promise<{ invoiceId: string }> {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await this.scope();
    const booking = await this.findOpenOrThrow(tenantId, siteId, id);
    if (booking.fee_cost_bearer !== CostBearer.CUSTOMER) {
      throw loanerFeeNotCustomerBorneException();
    }
    // A discarded draft leaves its order behind: invoice that one again, unless it was cancelled since.
    const order = booking.fee_sales_order;
    const salesOrderId =
      order && order.status !== SalesOrderStatus.CANCELLED
        ? order.id
        : await this.createFeeSalesOrder(tenantId, booking);
    return { invoiceId: await this.invoiceOf(tenantId, salesOrderId) };
  }

  private async createFeeSalesOrder(
    tenantId: string,
    booking: Awaited<ReturnType<LoanerFeesService['findOpenOrThrow']>>,
  ): Promise<string> {
    const day = (value: Date) => formatLoanerPeriodBound(value).slice(0, 10);
    const from = booking.handed_over_at ?? booking.planned_from;
    const to = booking.returned_at ?? booking.planned_to;
    // The rate includes VAT and the order stores net, at the loaner fee's VAT rate (AUT-4343).
    const siteId = booking.loaner_vehicle.site_id;
    const [groupRate, policy] = await Promise.all([
      loadLoanerFeeVatRate(this.prisma, tenantId, siteId),
      resolveSalesOrderTaxPolicy(this.prisma, tenantId, siteId),
    ]);
    // A group rate the country does not have is ignored, as on workshop lines.
    const vatRate = policy.allowedRates.includes(groupRate.toNumber())
      ? groupRate
      : new Prisma.Decimal(policy.defaultRate);
    const netUnitPrice = convertGrossUnitPriceToNet(
      new Prisma.Decimal(booking.fee_unit_price_cents ?? 0).div(100),
      vatRate,
    );
    const order = await this.salesOrders.create({
      customer_id: loanerFeePayerOf(booking).customerId,
      items: [
        {
          description: `${LOANER_FEE_DESCRIPTION} ${booking.loaner_vehicle.display_name}, ${day(from)}–${day(to)}`,
          quantity: booking.fee_quantity_days ?? 1,
          unit_price: Number(netUnitPrice),
          tax_rate: vatRate.toNumber(),
        },
      ],
    });
    // Claims the booking; a parallel request that got here first keeps its order, ours is removed.
    const claimed = await this.prisma.loanerBooking.updateMany({
      where: {
        tenant_id: tenantId,
        id: booking.id,
        fee_sales_order_id: booking.fee_sales_order_id,
        fee_waived_at: null,
      },
      data: { fee_sales_order_id: order.id },
    });
    if (claimed.count === 0) {
      await this.salesOrders.remove(order.id);
      throw loanerFeeNotOpenException();
    }
    return order.id;
  }

  private async invoiceOf(
    tenantId: string,
    salesOrderId: string,
  ): Promise<string> {
    try {
      // AUT-4520: the fee bills a use that already happened, so the credit limit
      // does not hold it back; going above it is still logged.
      const invoice = await this.salesOrders.createInvoiceFromOrder(
        salesOrderId,
        LOANER_FEE_CREDIT_REASON,
      );
      return invoice.id;
    } catch (error) {
      const existing = await this.prisma.invoice.findFirst({
        where: { tenant_id: tenantId, sales_order_id: salesOrderId },
        select: { id: true },
      });
      if (existing) return existing.id;
      throw error;
    }
  }

  async waive(id: string, reason: string): Promise<{ id: string }> {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await this.scope();
    const booking = await this.findOpenOrThrow(tenantId, siteId, id);
    const result = await this.prisma.loanerBooking.updateMany({
      where: { ...buildOpenLoanerFeeWhere(tenantId, siteId), id },
      data: { fee_waived_at: getLoanerNow(), fee_waived_reason: reason },
    });
    if (result.count === 0) throw loanerFeeNotOpenException();
    // A discarded draft leaves its order behind; it must not be invoiced after the waiver.
    if (booking.fee_sales_order?.status === SalesOrderStatus.DRAFT) {
      await this.salesOrders.remove(booking.fee_sales_order.id);
    }
    return { id };
  }
}
