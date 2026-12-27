import { NotFoundException } from '@nestjs/common';
import {
  Prisma,
  VehiclePurchaseStatus,
  VehicleSaleStatus,
} from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { VehiclePurchaseReversalService } from '../vehicle-purchase-reversal.service.js';
import { invoiceBalanceSelect } from '../../finance/receivables/invoice-balance.js';
import { findValueBlock } from './trade-in-revaluation.helpers.js';

type Db = Prisma.TransactionClient | PrismaService;

export type SaleScope = { tenantId: string; siteIds: string[] };

/** The sale with its trade-in car and invoice, read through the authorized sites. */
export async function loadTradeInSale(
  db: Db,
  scope: SaleScope,
  saleId: string,
) {
  const sale = await db.vehicleSale.findFirst({
    where: {
      id: saleId,
      tenant_id: scope.tenantId,
      site_id: { in: scope.siteIds },
    },
    include: {
      invoice: {
        select: {
          id: true,
          invoice_number: true,
          status: true,
          ...invoiceBalanceSelect(scope.tenantId),
        },
      },
    },
  });
  if (!sale) {
    throw new NotFoundException({
      code: 'VEHICLE_SALE_NOT_FOUND',
      message: `Vehicle sale ${saleId} not found`,
    });
  }
  const purchase = sale.trade_in_purchase_id
    ? await db.vehiclePurchase.findFirst({
        where: {
          id: sale.trade_in_purchase_id,
          tenant_id: scope.tenantId,
          site_id: { in: scope.siteIds },
        },
        include: {
          vehicle: true,
          loan: { select: { bank: true, amount: true } },
        },
      })
    : null;
  return { sale, purchase };
}

export type TradeInSaleState = Awaited<ReturnType<typeof loadTradeInSale>>;

export async function valueBlock(
  db: Db,
  purchases: VehiclePurchaseReversalService,
  tenantId: string,
  { sale, purchase }: TradeInSaleState,
) {
  const stockBlock =
    purchase?.status === VehiclePurchaseStatus.RECEIVED
      ? await purchases.findTradeInReturnBlock(db, purchase, tenantId)
      : null;
  return findValueBlock({
    saleStatus: sale.status,
    invoiceCredited:
      sale.status === VehicleSaleStatus.INVOICED &&
      (!sale.invoice || sale.invoice.credit_notes.length > 0),
    purchaseStatus: purchase?.status ?? null,
    taxBasis: purchase?.tax_basis ?? null,
    carGone: stockBlock === 'VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD',
    hasActualValue: Boolean(purchase?.trade_in_actual_value),
  });
}
