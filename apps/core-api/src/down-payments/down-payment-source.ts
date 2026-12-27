import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  CostBearer,
  InvoiceTaxMode,
  Prisma,
  SalesOrderStatus,
  VehicleSaleStatus,
  WorkshopOrderStatus,
  type Customer,
  type Vehicle,
} from '@prisma/client';
import { assertNotSalesQuote } from '../sales/helpers/sales-quote.helpers.js';
import { withoutLinesOfCancelledParts } from '../workshop/workshop-core-lines.js';
import {
  loadDefaultRevenueGroups,
  revenueGroupColumns,
  type RevenueGroupRef,
} from '../finance/default-revenue-groups.helpers.js';
import type { DownPaymentSource } from '../invoices/down-payment-settlement.js';
import type { InvoiceSnapshotV2Margin } from '../invoices/invoice-snapshot-v2.js';
import { orderPayerRecordOf } from '../invoices/payer/order-payer.js';
import {
  buildFinalizeFigures,
  findFinalizeLedgerEntries,
  findSaleForFinalize,
} from '../vehicle-stock/vehicle-sale.finalize.js';
import {
  loadSaleDeposit,
  type SaleDepositCredit,
} from '../vehicle-stock/vehicle-sale-deposit-settlement.js';
import {
  assertTaxConfirmed,
  isStandardSale,
  loadSalePurchaseTax,
} from '../vehicle-stock/vehicle-sale-tax.js';
import { loadSiteVatRate } from '../vehicle-stock/vehicle-sale-vat.js';
import { grossByRate, type RateGross } from './down-payment-amount.js';

export const DOWN_PAYMENT_ORDER_CLOSED = 'DOWN_PAYMENT_ORDER_CLOSED';

/** What a down payment invoice needs to know about its order. */
export type DownPaymentOrder = {
  source: DownPaymentSource;
  /** Order number, or the vehicle for a sale; named on the invoice line. */
  reference: string;
  customer: Customer;
  vehicle: Vehicle | null;
  taxMode: InvoiceTaxMode;
  rates: RateGross[];
  /** Margin facts of the whole sale; the down payment carries its share of the VAT. */
  margin?: InvoiceSnapshotV2Margin;
  revenueGroup?: ReturnType<typeof revenueGroupColumns>;
  /** Money already received on the reservation of the vehicle. */
  deposit: SaleDepositCredit | null;
};

function orderClosed() {
  return new ConflictException({
    code: DOWN_PAYMENT_ORDER_CLOSED,
    message: 'This order is already invoiced or cancelled.',
  });
}

const withTax = (net: Prisma.Decimal, rate: Prisma.Decimal) =>
  net.mul(rate.div(100).add(1));

async function salesOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  id: string,
  siteId: string,
): Promise<DownPaymentOrder> {
  const order = await tx.salesOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    include: {
      items: true,
      customer: true,
      bill_to_customer: true,
      vehicle: true,
    },
  });
  if (!order) throw new NotFoundException('Sales order not found');
  if (
    order.status === SalesOrderStatus.INVOICED ||
    order.status === SalesOrderStatus.CANCELLED
  ) {
    throw orderClosed();
  }
  assertNotSalesQuote(order.status);
  return {
    source: { sales_order_id: order.id },
    reference: order.order_number,
    customer: orderPayerRecordOf(order),
    vehicle: order.vehicle,
    taxMode: InvoiceTaxMode.STANDARD,
    rates: grossByRate(
      order.items.map((item) => ({
        rate: item.tax_rate,
        gross: withTax(item.total, item.tax_rate),
      })),
    ),
    deposit: null,
  };
}

async function workshopOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  id: string,
  siteId: string,
): Promise<DownPaymentOrder> {
  const order = await tx.workshopOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    include: {
      customer: true,
      bill_to_customer: true,
      vehicle: true,
      tasks: { include: { line_items: true } },
    },
  });
  const payer = order && orderPayerRecordOf(order);
  if (!order || !payer) throw new NotFoundException('Workshop order not found');
  if (
    order.status === WorkshopOrderStatus.INVOICED ||
    order.status === WorkshopOrderStatus.CANCELLED
  ) {
    throw orderClosed();
  }
  const lines = order.tasks.flatMap((task) =>
    // AUT-644: a cancelled part's deposit is not billed, so it is no part of the base.
    withoutLinesOfCancelledParts(task.line_items)
      .filter(
        (line) =>
          (line.cost_bearer ?? task.cost_bearer) === CostBearer.CUSTOMER,
      )
      .map((line) => {
        const rate = line.tax_rate ?? new Prisma.Decimal(0);
        return {
          rate,
          gross: line.gross_unit_price
            ? line.quantity.mul(line.gross_unit_price)
            : withTax(line.quantity.mul(line.unit_price), rate),
        };
      }),
  );
  return {
    source: { workshop_order_id: order.id },
    reference: order.order_number,
    customer: payer,
    vehicle: order.vehicle,
    taxMode: InvoiceTaxMode.STANDARD,
    rates: grossByRate(lines),
    deposit: null,
  };
}

function groupColumns(group: RevenueGroupRef | undefined) {
  return revenueGroupColumns(group ?? null);
}

async function vehicleSale(
  tx: Prisma.TransactionClient,
  tenantId: string,
  id: string,
  siteId: string,
): Promise<DownPaymentOrder> {
  const sale = await findSaleForFinalize(tx, id, tenantId, siteId);
  if (sale.status !== VehicleSaleStatus.DRAFT) throw orderClosed();
  const purchase = await loadSalePurchaseTax(
    tx,
    tenantId,
    sale.vehicle_id,
    siteId,
  );
  assertTaxConfirmed(purchase);
  const standard = isStandardSale(sale.vehicle, sale.margin_waived);
  const rate = await loadSiteVatRate(tx, tenantId, siteId);
  const margin = standard
    ? undefined
    : buildFinalizeFigures(
        sale,
        await findFinalizeLedgerEntries(tx, tenantId, sale, siteId),
        rate,
        { standard, basis: purchase?.facts.tax_basis ?? null },
      ).margin;
  const groups = await loadDefaultRevenueGroups(tx, tenantId);
  return {
    source: { vehicle_sale_id: sale.id },
    reference: [sale.vehicle.make, sale.vehicle.model, sale.vehicle.vin]
      .filter(Boolean)
      .join(' '),
    customer: sale.customer,
    vehicle: sale.vehicle,
    taxMode: standard ? InvoiceTaxMode.STANDARD : InvoiceTaxMode.MARGIN_SCHEME,
    rates: [{ rate, gross: sale.sale_price }],
    margin,
    revenueGroup: groupColumns(
      standard ? groups.vehicle_standard : groups.vehicle_margin,
    ),
    deposit: await loadSaleDeposit(tx, tenantId, sale),
  };
}

export function loadDownPaymentOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  source: DownPaymentSource,
  siteId: string,
): Promise<DownPaymentOrder> {
  if ('sales_order_id' in source) {
    return salesOrder(tx, tenantId, source.sales_order_id, siteId);
  }
  if ('workshop_order_id' in source) {
    return workshopOrder(tx, tenantId, source.workshop_order_id, siteId);
  }
  return vehicleSale(tx, tenantId, source.vehicle_sale_id, siteId);
}
