import { Injectable, NotFoundException } from '@nestjs/common';
import { InvoiceStatus, Prisma } from '@prisma/client';
import { RegisterPaymentOptionsService } from '../../cash-register/payment/register-payment-options.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { isCustomerBlockedForAction } from '../../customer/customer-block.helpers.js';
import {
  checkoutInvoiceSelect,
  checkoutPaymentWay,
  checkoutRegisters,
  issuedMoney,
  payerName,
  upcomingAmounts,
} from '../../invoices/checkout/checkout-preview.helpers.js';
import {
  salesOrderNumberFor,
  salesOrdersMissingNumber,
} from '../../invoices/invoice-payer-reference.helpers.js';
import { orderPayerRecordOf } from '../../invoices/payer/order-payer.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { assertNotDelivered } from '../helpers/sales-order-cancel.helpers.js';
import { salesOrderTotals } from '../helpers/sales-order-invoice.helpers.js';
import { loadSalesAltteilContext } from '../helpers/sales-core-lines.js';
import type {
  CheckoutBlocker,
  SalesOrderCheckoutDto,
} from './dto/sales-order-checkout.dto.js';

type Money = {
  gross: Prisma.Decimal;
  downPayments: Prisma.Decimal;
  amountToPay: Prisma.Decimal;
  blocker: CheckoutBlocker | null;
};

function orderSelect(tenantId: string) {
  return {
    status: true,
    site_id: true,
    payer_order_number: true,
    customer_id: true,
    bill_to_customer_id: true,
    items: {
      include: { catalog_item: { select: { retail_price: true } } },
    },
    loaner_fee_booking: { select: { fee_unit_price_cents: true } },
    customer: true,
    bill_to_customer: true,
    site: { select: { legal_entity: { select: { rksv_mode: true } } } },
    invoice: { select: checkoutInvoiceSelect(tenantId) },
  } satisfies Prisma.SalesOrderSelect;
}

type CheckoutOrder = Prisma.SalesOrderGetPayload<{
  select: ReturnType<typeof orderSelect>;
}>;
type Payer = CheckoutOrder['customer'];

/** AUT-4731: what "Kassieren" on a sales order would take. Read only; every step runs through its own endpoint. */
@Injectable()
export class SalesOrderCheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly registerOptions: RegisterPaymentOptionsService,
  ) {}

  async preview(orderId: string): Promise<SalesOrderCheckoutDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const order = await this.prisma.salesOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: { in: siteIds } },
      select: orderSelect(tenantId),
    });
    if (!order?.site_id) throw new NotFoundException('Sales order not found');
    assertNotDelivered(order.status);

    const { invoice } = order;
    const payer = invoice?.customer ?? orderPayerRecordOf(order);
    const issued = invoice && invoice.status !== InvoiceStatus.DRAFT;
    const money: Money = issued
      ? { ...issuedMoney(invoice), blocker: null }
      : await this.upcomingMoney(tenantId, orderId, order, payer);
    const way = await checkoutPaymentWay(this.prisma, {
      tenantId,
      siteId: order.site_id,
      mode: order.site!.legal_entity.rksv_mode,
    });
    const { registers, blocker } = await checkoutRegisters(
      this.registerOptions,
      tenantId,
      order.site_id,
      way,
    );

    return {
      recipientName: payerName(payer),
      recipientEmail: payer.email,
      gross: money.gross.toFixed(2),
      downPayments: money.downPayments.toFixed(2),
      amountToPay: money.amountToPay.toFixed(2),
      paymentWay: way,
      registers,
      blocker: money.blocker ?? blocker,
      orderNumberMissing:
        !issued &&
        salesOrdersMissingNumber(payer, [
          { payer_order_number: salesOrderNumberFor(order, payer.id) },
        ]).length > 0,
      invoice: invoice
        ? {
            id: invoice.id,
            number: invoice.invoice_number,
            status: invoice.status,
          }
        : null,
    };
  }

  private async upcomingMoney(
    tenantId: string,
    orderId: string,
    order: CheckoutOrder,
    payer: Payer,
  ): Promise<Money> {
    const gross =
      order.invoice?.total_gross ??
      salesOrderTotals(
        order.items,
        order.loaner_fee_booking?.fee_unit_price_cents,
        await loadSalesAltteilContext(this.prisma, tenantId, order),
      ).totalGross;
    const money = await upcomingAmounts(this.prisma, {
      tenantId,
      source: { sales_order_id: orderId },
      payerId: payer.id,
      gross,
    });
    return {
      ...money,
      blocker: isCustomerBlockedForAction(payer.block_level, 'INVOICING')
        ? 'CUSTOMER_BLOCKED'
        : money.blocker,
    };
  }
}
