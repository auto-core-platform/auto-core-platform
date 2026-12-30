import { isTaxFreeCase } from '../invoices/tax-case/tax-case.js';
import {
  revenueGroupColumns,
  type DefaultRevenueGroups,
  type RevenueGroupRef,
} from '../finance/default-revenue-groups.helpers.js';
import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  InvoiceStatus,
  InvoiceTaxCase,
  InvoiceTaxMode,
  Prisma,
  VehicleSaleStatus,
  type VehiclePurchase,
  type VehiclePurchaseTaxBasis,
} from '@prisma/client';
import { deductibleInputVat, vatInGross } from './vehicle-tax.js';
import { computeStandardInvoiceTotals } from '../invoices/invoice-snapshot-v2.js';
import { omitInvoiceSnapshot } from '../invoices/invoice-response.mapper.js';
import { generateInvoiceNumber } from '../sales/helpers/invoice-number.helpers.js';
import { stripVehicleIdentityResolutionState } from '../vehicle/vehicle-identity.util.js';
import { omitKaufvertragArchiveInternals } from './kaufvertrag/kaufvertrag-sale-response.js';
import {
  costBasisOfCurrentCycle,
  marginVatGross,
  taxPurchasePrice,
} from './vehicle-cost.js';
import {
  SALE_STATE_CHANGED_MESSAGE,
  assertFinalizableTradeIn,
} from './vehicle-sale.guards.js';
import { buildMarginSaleInvoiceLines } from './vehicle-trade-in.js';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { vehicleInvoiceDescription } from './vehicle-sale-invoice-texts.js';
import { buildSaleLineInvoice } from './lines/vehicle-sale-line.invoice.js';
import { extraLines, type SaleLine } from './lines/vehicle-sale-line.rules.js';

export const PURCHASE_PRICE_MISSING_CODE =
  'VEHICLE_SALE_PURCHASE_PRICE_MISSING';

export type FinalizeSale = Prisma.VehicleSaleGetPayload<{
  include: {
    vehicle: true;
    customer: true;
    financing: true;
    site: {
      select: {
        address_city: true;
        legal_entity: { select: { country_iso: true; address_city: true } };
      };
    };
  };
}>;

type LedgerEntries = Awaited<
  ReturnType<Prisma.TransactionClient['vehicleLedgerEntry']['findMany']>
>;

/** Loads the sale within a site scope, or throws NotFound. */
export async function findSaleForFinalize(
  tx: Prisma.TransactionClient,
  id: string,
  tenantId: string,
  siteId: string,
): Promise<FinalizeSale> {
  const sale = await tx.vehicleSale.findFirst({
    where: {
      id,
      tenant_id: tenantId,
      site_id: siteId,
      vehicle: { is: { tenant_id: tenantId, site_id: siteId } },
      customer: { is: { tenant_id: tenantId } },
    },
    include: {
      vehicle: true,
      customer: true,
      financing: true,
      site: {
        select: {
          address_city: true,
          legal_entity: { select: { country_iso: true, address_city: true } },
        },
      },
    },
  });
  if (!sale) {
    throw new NotFoundException({
      code: 'VEHICLE_SALE_NOT_FOUND',
      message: `Vehicle sale ${id} not found`,
    });
  }
  return sale;
}

/** Re-reads the sale as a DRAFT under the lock site; a changed draft is a concurrency conflict. */
export async function findLockedDraftForFinalize(
  tx: Prisma.TransactionClient,
  id: string,
  tenantId: string,
  lockSiteId: string,
): Promise<FinalizeSale> {
  // A no-op write takes the row lock: a draft save without the site lock waits until the invoice is committed.
  await tx.vehicleSale.updateMany({
    where: {
      id,
      tenant_id: tenantId,
      site_id: lockSiteId,
      status: VehicleSaleStatus.DRAFT,
    },
    data: { status: VehicleSaleStatus.DRAFT },
  });
  const lockedSale = await tx.vehicleSale.findFirst({
    where: {
      id,
      tenant_id: tenantId,
      site_id: lockSiteId,
      status: VehicleSaleStatus.DRAFT,
      vehicle: { is: { tenant_id: tenantId, site_id: lockSiteId } },
      customer: { is: { tenant_id: tenantId } },
    },
    include: {
      vehicle: true,
      customer: true,
      financing: true,
      site: {
        select: {
          address_city: true,
          legal_entity: { select: { country_iso: true, address_city: true } },
        },
      },
    },
  });
  if (!lockedSale) {
    throw new ConflictException({
      code: 'VEHICLE_SALE_STATE_CHANGED',
      message: SALE_STATE_CHANGED_MESSAGE,
    });
  }
  return lockedSale;
}

/**
 * All ledger rows of the vehicle. The cost basis counts the current stock cycle only; the purchase price
 * of a cycle started by an old take-back is read from the earlier one.
 */
export function findFinalizeLedgerEntries(
  tx: Prisma.TransactionClient,
  tenantId: string,
  sale: FinalizeSale,
  persistedSiteId: string,
): Promise<LedgerEntries> {
  return tx.vehicleLedgerEntry.findMany({
    where: {
      tenant_id: tenantId,
      vehicle_id: sale.vehicle_id,
      vehicle: { is: { tenant_id: tenantId, site_id: persistedSiteId } },
    },
  });
}

/**
 * Reads the attached trade-in after the guarded status update, so a concurrent trade-in save
 * (which takes the same site lock first) cannot change the link before the invoice is written.
 */
export async function loadFinalizableTradeIn(
  tx: Prisma.TransactionClient,
  tenantId: string,
  sale: FinalizeSale,
  persistedSiteId: string,
): Promise<VehiclePurchase | null> {
  const tradeInPurchase = sale.trade_in_purchase_id
    ? await tx.vehiclePurchase.findFirst({
        where: {
          id: sale.trade_in_purchase_id,
          tenant_id: tenantId,
          site_id: persistedSiteId,
        },
      })
    : null;
  return assertFinalizableTradeIn(sale, tradeInPurchase, persistedSiteId);
}

/** Numbers a finalized invoice once; a second number on the same invoice is a concurrency conflict. */
export async function assignInvoiceNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  siteId?: string | null,
): Promise<string> {
  const invoiceNumber = await generateInvoiceNumber(tx, tenantId, { siteId });
  const invoiceNumberUpdate = await tx.invoice.updateMany({
    where: {
      id: invoiceId,
      tenant_id: tenantId,
      status: InvoiceStatus.FINALIZED,
      invoice_number: null,
    },
    data: { invoice_number: invoiceNumber },
  });
  if (invoiceNumberUpdate.count !== 1) {
    throw new ConflictException({
      code: 'VEHICLE_SALE_INVOICE_CHANGED',
      message: 'Invoice was already transitioned by another request',
    });
  }
  return invoiceNumber;
}

/** AUT-3330: a tax-free case bills the agreed price without VAT; margin sales cannot take one. */
function standardSaleTaxRate(
  taxRate: Prisma.Decimal,
  taxCase: InvoiceTaxCase | null,
): Prisma.Decimal {
  return isTaxFreeCase(taxCase) ? new Prisma.Decimal(0) : taxRate;
}

/**
 * Figures of the sale: purchase price, net cost basis, VAT (on the margin, or on the whole price for a
 * standard-VAT sale), net amount and the margin snapshot.
 */
export function buildFinalizeFigures(
  sale: FinalizeSale,
  entries: LedgerEntries,
  taxRate: Prisma.Decimal,
  tax: { standard: boolean; basis: VehiclePurchaseTaxBasis | null },
  /** AUT-4240: the part of the price that the trade-in is not worth; margin sales only. */
  tradeInExcess = new Prisma.Decimal(0),
) {
  const purchasePrice = taxPurchasePrice(entries);
  if (purchasePrice === null) {
    throw new UnprocessableEntityException({
      code: PURCHASE_PRICE_MISSING_CODE,
      message: 'No purchase price is recorded for this vehicle.',
    });
  }
  const inputVat = deductibleInputVat(purchasePrice, tax.basis, taxRate);
  const basis = costBasisOfCurrentCycle(entries).sub(inputVat);
  const salesTaxRate = tax.standard
    ? standardSaleTaxRate(taxRate, sale.tax_case)
    : taxRate;
  const vat = tax.standard
    ? vatInGross(sale.sale_price, salesTaxRate)
    : marginVatGross(
        sale.sale_price.sub(tradeInExcess),
        purchasePrice,
        taxRate,
      );
  return {
    standard: tax.standard,
    basis,
    inputVat,
    purchasePrice,
    taxRate: salesTaxRate,
    vat,
    net: sale.sale_price.sub(vat),
    margin: tax.standard
      ? undefined
      : {
          cost_basis: basis.toFixed(2),
          purchase_price: purchasePrice.toFixed(2),
          margin_tax: vat.toFixed(2),
          tax_rate: taxRate.toFixed(2),
          calculation_profile: 'vehicle-margin-v2',
          ...(tradeInExcess.gt(0)
            ? { trade_in_excess: tradeInExcess.toFixed(2) }
            : {}),
        },
  };
}

/** One vehicle line with shown VAT; the gross unit price keeps the invoice total at the agreed price. */
function standardSaleLines(input: {
  description: string;
  net: Prisma.Decimal;
  gross: Prisma.Decimal;
  taxRate: Prisma.Decimal;
  revenueGroup: RevenueGroupRef | null;
}) {
  return [
    {
      description: input.description,
      quantity: new Prisma.Decimal(1),
      unit_price: input.net,
      gross_unit_price: input.gross,
      tax_rate: input.taxRate,
      line_total: input.net,
      // Not the margin revenue group: its account is for the margin scheme.
      ...revenueGroupColumns(input.revenueGroup),
    },
  ];
}

/** AUT-4724: the net the invoice of a standard-VAT sale gets for its price; a down payment takes the same. */
export function standardSaleNet(input: {
  salePrice: Prisma.Decimal;
  taxRate: Prisma.Decimal;
  lines: readonly SaleLine[];
  groups: DefaultRevenueGroups;
}): Prisma.Decimal | undefined {
  if (extraLines(input.lines).length === 0) {
    return input.salePrice.sub(vatInGross(input.salePrice, input.taxRate));
  }
  const { totals, nonRevenueTotal } = buildSaleLineInvoice({
    ...input,
    vehicleDescription: '',
  });
  // Money paid for the customer (AUT-4550) is on the invoice but no part of the price.
  return totals.totalGross.sub(nonRevenueTotal).eq(input.salePrice)
    ? totals.totalNet.sub(nonRevenueTotal)
    : undefined;
}

/**
 * AUT-4789: rate, net, VAT and rounding the invoice of a standard-VAT sale states for the whole price,
 * before any down payment is deducted. Net is without money paid for the customer and NoVA.
 */
export function standardSaleAmounts(input: {
  salePrice: Prisma.Decimal;
  taxRate: Prisma.Decimal;
  taxCase: InvoiceTaxCase | null;
  lines: readonly SaleLine[];
}) {
  const { salePrice, lines } = input;
  const taxRate = standardSaleTaxRate(input.taxRate, input.taxCase);
  if (extraLines(lines).length > 0) {
    const { totals, nonRevenueTotal } = buildSaleLineInvoice({
      lines,
      vehicleDescription: '',
      taxRate,
      groups: {},
    });
    return {
      taxRate,
      net: totals.totalNet.sub(nonRevenueTotal),
      tax: totals.totalTax,
      rounding: totals.roundingAmount,
    };
  }
  const totals = computeStandardInvoiceTotals(
    standardSaleLines({
      description: '',
      net: salePrice.sub(vatInGross(salePrice, taxRate)),
      gross: salePrice,
      taxRate,
      revenueGroup: null,
    }).map((line) => ({
      id: '0',
      quantity: line.quantity,
      unitPrice: line.unit_price,
      grossUnitPrice: line.gross_unit_price,
      taxRate: line.tax_rate,
      lineDiscountType: null,
      lineDiscountValue: null,
    })),
  );
  return {
    taxRate,
    net: totals.totalNet,
    tax: totals.totalTax,
    rounding: totals.roundingAmount,
  };
}

/**
 * The handover day is the date of supply (§ 14 (4) no. 6 UStG), as noon UTC like the default date of supply.
 * Without one it stays open, and the invoice day is used.
 */
function handoverSupplyDate(handedOverAt: Date | null): Date | null {
  return handedOverAt
    ? new Date(`${handedOverAt.toISOString().slice(0, 10)}T12:00:00.000Z`)
    : null;
}

function buildSaleItems(input: {
  figures: {
    standard: boolean;
    net: Prisma.Decimal;
    taxRate: Prisma.Decimal;
  };
  /** The car as the invoice names it. */
  description: string;
  salePrice: Prisma.Decimal;
  groups: DefaultRevenueGroups;
  lines: readonly SaleLine[];
}) {
  const { figures, description, salePrice, groups } = input;
  if (figures.standard && extraLines(input.lines).length > 0) {
    return buildSaleLineInvoice({
      lines: input.lines,
      vehicleDescription: description,
      taxRate: figures.taxRate,
      groups,
    });
  }
  const items = figures.standard
    ? standardSaleLines({
        description,
        net: figures.net,
        gross: salePrice,
        taxRate: figures.taxRate,
        revenueGroup: groups.vehicle_standard ?? null,
      })
    : buildMarginSaleInvoiceLines({
        vehicleDescription: description,
        salePrice,
        taxRate: figures.taxRate,
        revenueGroup: groups.vehicle_margin ?? null,
      });
  return { items, totals: null, nonRevenueTotal: undefined };
}

export function buildVehicleSaleInvoiceData(input: {
  tenantId: string;
  posted: Pick<
    FinalizeSale,
    'customer_id' | 'vehicle_id' | 'id' | 'handed_over_at' | 'vehicle'
  > &
    Partial<Pick<FinalizeSale, 'tax_case' | 'tax_case_evidence'>>;
  ownership: { siteId: string; legalEntityId: string };
  invoiceDate: Date;
  dueDate: Date;
  figures: {
    standard: boolean;
    net: Prisma.Decimal;
    vat: Prisma.Decimal;
    taxRate: Prisma.Decimal;
  };
  /** The language of the invoice document (AUT-3584). */
  language: DisplayLanguage;
  salePrice: Prisma.Decimal;
  /** AUT-2595: default revenue groups of the finance settings; empty without one. */
  groups: DefaultRevenueGroups;
  /** AUT-4545: lines of a standard sale; without further lines the sale is one price. */
  lines: readonly SaleLine[];
}) {
  const { items, totals, nonRevenueTotal } = buildSaleItems({
    ...input,
    description: vehicleInvoiceDescription(
      input.posted.vehicle,
      input.language,
    ),
  });
  const supplyDate = handoverSupplyDate(input.posted.handed_over_at);
  return {
    tenant_id: input.tenantId,
    customer_id: input.posted.customer_id,
    vehicle_id: input.posted.vehicle_id,
    vehicle_sale_id: input.posted.id,
    ...(input.posted.tax_case
      ? {
          tax_case: input.posted.tax_case,
          tax_case_evidence: input.posted.tax_case_evidence ?? undefined,
        }
      : {}),
    site_id: input.ownership.siteId,
    legal_entity_id: input.ownership.legalEntityId,
    currency: 'EUR',
    tax_mode: input.figures.standard
      ? InvoiceTaxMode.STANDARD
      : InvoiceTaxMode.MARGIN_SCHEME,
    status: InvoiceStatus.FINALIZED,
    invoice_number: null,
    date: input.invoiceDate,
    supply_date_from: supplyDate,
    supply_date_to: supplyDate,
    due_date: input.dueDate,
    total_net: totals?.totalNet ?? input.figures.net,
    total_tax: totals?.totalTax ?? input.figures.vat,
    total_gross: totals?.totalGross ?? input.salePrice,
    non_revenue_total: nonRevenueTotal,
    items: {
      create: items.map((line) => ({
        tenant_id: input.tenantId,
        ...line,
      })),
    },
  };
}

export type FinalizedInvoice = Prisma.InvoiceGetPayload<{
  include: { items: true; customer: true; vehicle: true };
}> & { invoice_number: string };

export function buildFinalizeResponse<Snapshot>(
  posted: FinalizeSale,
  invoiceWithNumber: FinalizedInvoice,
  snapshot: Snapshot,
) {
  return {
    ...omitKaufvertragArchiveInternals(posted),
    status: VehicleSaleStatus.INVOICED,
    vehicle: stripVehicleIdentityResolutionState(posted.vehicle),
    invoice: omitInvoiceSnapshot({
      ...invoiceWithNumber,
      vehicle: invoiceWithNumber.vehicle
        ? stripVehicleIdentityResolutionState(invoiceWithNumber.vehicle)
        : invoiceWithNumber.vehicle,
      snapshot,
    }),
  };
}
