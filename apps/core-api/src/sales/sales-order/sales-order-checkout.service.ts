import { Injectable, NotFoundException } from '@nestjs/common';
import { InvoiceStatus, Prisma, RksvMode } from '@prisma/client';
import { RegisterPaymentOptionsService } from '../../cash-register/payment/register-payment-options.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { isCustomerBlockedForAction } from '../../customer/customer-block.helpers.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../../finance/receivables/invoice-balance.js';
import { openDownPaymentWhere } from '../../invoices/down-payment-settlement.js';
import { orderPayerRecordOf } from '../../invoices/payer/order-payer.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { usesCashRegister } from '../../settlement/settlement-register-gate.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { salesOrderTotals } from '../helpers/sales-order-invoice.helpers.js';
import type {
  CheckoutBlocker,
  CheckoutPaymentWay,
  SalesOrderCheckoutDto,
} from './dto/sales-order-checkout.dto.js';

const ZERO = new Prisma.Decimal(0);

type Money = {
  gross: Prisma.Decimal;
  downPayments: Prisma.Decimal;
  amountToPay: Prisma.Decimal;
  blocker: CheckoutBlocker | null;
};

function orderSelect(tenantId: string) {
  return {
    site_id: true,
    items: true,
    loaner_fee_booking: { select: { fee_unit_price_cents: true } },
    customer: true,
    bill_to_customer: true,
    site: { select: { legal_entity: { select: { rksv_mode: true } } } },
    invoice: {
      select: {
        id: true,
        invoice_number: true,
        status: true,
        customer: true,
        ...invoiceBalanceSelect(tenantId),
        settled_down_payments: {
          select: { invoice: { select: { total_gross: true } } },
        },
      },
    },
  } satisfies Prisma.SalesOrderSelect;
}

type CheckoutOrder = Prisma.SalesOrderGetPayload<{
  select: ReturnType<typeof orderSelect>;
}>;
type Payer = CheckoutOrder['customer'];

const sum = (values: Prisma.Decimal[]) =>
  values.reduce((total, value) => total.add(value), ZERO);

function payerName(payer: Payer): string {
  return (
    payer.company_name ||
    [payer.first_name, payer.last_name].filter(Boolean).join(' ')
  );
}

/** An issued invoice already deducted its down payments; only what is still open is taken. */
function issuedMoney(
  invoice: NonNullable<CheckoutOrder['invoice']>,
): Omit<Money, 'blocker'> {
  const downPayments = sum(
    invoice.settled_down_payments.map((row) => row.invoice.total_gross),
  );
  return {
    gross: invoice.total_gross.add(downPayments),
    downPayments,
    amountToPay:
      invoice.status === InvoiceStatus.CANCELLED
        ? ZERO
        : computeInvoiceBalance(invoice).outstanding,
  };
}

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

    const { invoice } = order;
    const payer = invoice?.customer ?? orderPayerRecordOf(order);
    const issued = invoice && invoice.status !== InvoiceStatus.DRAFT;
    const money: Money = issued
      ? { ...issuedMoney(invoice), blocker: null }
      : await this.upcomingMoney(tenantId, orderId, order, payer);
    const way = await this.paymentWay(tenantId, order);
    const { registers, blocker } = await this.registersFor(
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
      invoice: invoice
        ? {
            id: invoice.id,
            number: invoice.invoice_number,
            status: invoice.status,
          }
        : null,
    };
  }

  /** Only a company with an ACP register needs one this person may take money at. */
  private async registersFor(
    tenantId: string,
    siteId: string,
    way: CheckoutPaymentWay | null,
  ) {
    if (way !== 'REGISTER') return { registers: [], blocker: null };
    const registers = await this.registerOptions.registers(tenantId, siteId);
    const blocker: CheckoutBlocker | null = registers.length
      ? null
      : 'NO_REGISTER';
    return { registers, blocker };
  }

  /** Before issue: the invoice total less the down payments that issuing deducts. */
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
      ).totalGross;
    const open = await this.prisma.invoiceDownPayment.findMany({
      where: openDownPaymentWhere(tenantId, { sales_order_id: orderId }),
      select: {
        invoice: {
          select: { status: true, total_gross: true, customer_id: true },
        },
      },
    });
    const downPayments = sum(open.map((row) => row.invoice.total_gross));
    const rest = new Prisma.Decimal(gross).sub(downPayments);
    const unpaid = open.some(
      ({ invoice }) =>
        invoice.status !== InvoiceStatus.PAID ||
        invoice.customer_id !== payer.id,
    );
    return {
      gross: new Prisma.Decimal(gross),
      downPayments,
      amountToPay: Prisma.Decimal.max(rest, ZERO),
      blocker: isCustomerBlockedForAction(payer.block_level, 'INVOICING')
        ? 'CUSTOMER_BLOCKED'
        : unpaid
          ? 'DOWN_PAYMENT_UNPAID'
          : rest.isNegative()
            ? 'DOWN_PAYMENT_EXCEEDS_TOTAL'
            : null,
    };
  }

  private async paymentWay(
    tenantId: string,
    order: CheckoutOrder,
  ): Promise<CheckoutPaymentWay | null> {
    const mode = order.site!.legal_entity.rksv_mode;
    const scope = { tenantId, siteId: order.site_id!, mode };
    if (await usesCashRegister(this.prisma, scope)) return 'REGISTER';
    if (mode === RksvMode.REQUIRED_EXTERNAL_KASSE) return 'EXTERNAL_KASSE';
    return mode === RksvMode.REQUIRED_ACP_RKSV ? 'SIGNED' : null;
  }
}
