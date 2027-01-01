import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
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
import { assertNotDelivered } from '../sales/helpers/sales-order-cancel.helpers.js';
import { assertNotSalesQuote } from '../sales/helpers/sales-quote.helpers.js';
import { withAltteilVatLines } from '../invoices/core-lines.js';
import {
  altteilContext,
  billedInvoiceLines,
  draftLineInputsFromOrder,
  findWorkshopOrderForDraftInvoice,
  sortedBillableLinesOfTask,
} from '../invoices/invoice-creation.helpers.js';
import {
  isSplitInvoicingEnabled,
  previewCostBearerTotals,
  withoutCurrentRound,
} from '../invoices/invoice-split-creation.helpers.js';
import {
  loadLineTaxContext,
  withLineTaxRates,
} from '../invoices/line-tax-rate.js';
import { loadShopSuppliesSettings } from '../invoices/shop-supplies.helpers.js';
import { DOCUMENT_LINE_ORDER } from '../sales/helpers/document-line-order.js';
import { salesOrderBilledLines } from '../sales/helpers/sales-order-invoice.helpers.js';
import { loadSalesAltteilContext } from '../sales/helpers/sales-core-lines.js';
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
  standardSaleNet,
} from '../vehicle-stock/vehicle-sale.finalize.js';
import { isTaxFreeCase } from '../invoices/tax-case/tax-case.js';
import { findSaleLines } from '../vehicle-stock/lines/vehicle-sale-line.store.js';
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
import { totalsByRate, type RateGross } from './down-payment-amount.js';

export const DOWN_PAYMENT_ORDER_CLOSED = 'DOWN_PAYMENT_ORDER_CLOSED';
export const DOWN_PAYMENT_TAX_FREE_SALE = 'DOWN_PAYMENT_TAX_FREE_SALE';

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

async function salesOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  id: string,
  siteId: string,
): Promise<DownPaymentOrder> {
  const order = await tx.salesOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    include: {
      items: {
        orderBy: [...DOCUMENT_LINE_ORDER],
        include: { catalog_item: { select: { retail_price: true } } },
      },
      loaner_fee_booking: { select: { fee_unit_price_cents: true } },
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
  assertNotDelivered(order.status);
  return {
    source: { sales_order_id: order.id },
    reference: order.order_number,
    customer: orderPayerRecordOf(order),
    vehicle: order.vehicle,
    taxMode: InvoiceTaxMode.STANDARD,
    rates: totalsByRate(
      salesOrderBilledLines(
        order.items,
        order.loaner_fee_booking?.fee_unit_price_cents,
        await loadSalesAltteilContext(tx, tenantId, order),
      ),
    ),
    deposit: null,
  };
}

/** AUT-4724: the lines the customer's invoice of this workshop order would get now. */
async function workshopInvoiceLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  id: string,
  siteId: string,
) {
  const found = await findWorkshopOrderForDraftInvoice(
    tx,
    tenantId,
    siteId,
    id,
  );
  // A draft of this round must not hide the lines it carries.
  const order = withoutCurrentRound(found!);
  const [split, shopSupplies, tax] = await Promise.all([
    isSplitInvoicingEnabled(tx, tenantId),
    loadShopSuppliesSettings(tx, tenantId, siteId),
    loadLineTaxContext(tx, tenantId, siteId),
  ]);
  if (split) {
    const { groups } = await previewCostBearerTotals(tx, {
      order,
      tenantId,
      orderSiteId: siteId,
      shopSupplies,
      tax,
    });
    return billedInvoiceLines(
      groups.find((group) => group.costBearer === CostBearer.CUSTOMER)?.lines ??
        [],
    );
  }
  if (!order.tasks.some((task) => sortedBillableLinesOfTask(task).length > 0)) {
    return [];
  }
  return billedInvoiceLines(
    withAltteilVatLines(
      withLineTaxRates(draftLineInputsFromOrder(order, shopSupplies), tax),
      altteilContext(order, tax),
    ),
  );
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
  return {
    source: { workshop_order_id: order.id },
    reference: order.order_number,
    customer: payer,
    vehicle: order.vehicle,
    taxMode: InvoiceTaxMode.STANDARD,
    rates: totalsByRate(await workshopInvoiceLines(tx, tenantId, id, siteId)),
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
  // AUT-4790: a down payment carries domestic VAT, which a tax-free final invoice cannot deduct.
  if (isTaxFreeCase(sale.tax_case)) {
    throw new UnprocessableEntityException({
      code: DOWN_PAYMENT_TAX_FREE_SALE,
      message:
        'A tax-free sale cannot have a down payment invoice yet. Charge the price on the final invoice.',
    });
  }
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
    rates: [
      {
        rate,
        gross: sale.sale_price,
        net: standard
          ? standardSaleNet({
              salePrice: sale.sale_price,
              taxRate: rate,
              lines: await findSaleLines(tx, tenantId, sale.id),
              groups,
            })
          : undefined,
      },
    ],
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
