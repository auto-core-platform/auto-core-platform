import {
  InvoiceTaxMode,
  Prisma,
  VehicleSaleStatus,
  VehicleTaxScheme,
  type Invoice,
  type Vehicle,
  type VehicleSale,
} from '@prisma/client';
import {
  costBasisOfCurrentCycle,
  marginVatGross,
  taxPurchasePrice,
} from './vehicle-cost.js';
import {
  deductibleInputVat,
  vatInGross,
  vehicleTaxScheme,
} from './vehicle-tax.js';
import { isTaxFreeCase } from '../invoices/tax-case/tax-case.js';
import {
  isStandardSale,
  isTaxUnconfirmed,
  type SalePurchaseTax,
} from './vehicle-sale-tax.js';

export type PreviewSale = VehicleSale & {
  vehicle: Pick<Vehicle, 'inventory_role' | 'tax_scheme'>;
  invoice:
    | (Pick<Invoice, 'tax_mode' | 'total_net' | 'total_tax'> &
        Partial<Pick<Invoice, 'non_revenue_total'>>)
    | null;
};

type LedgerEntries = Parameters<typeof taxPurchasePrice>[0];

type NetAndVat = { totalNet: Prisma.Decimal; totalTax: Prisma.Decimal };

/** The car alone, with the VAT contained in its price. */
function singlePriceFigures(
  price: Prisma.Decimal,
  vatRate: Prisma.Decimal,
): NetAndVat {
  const totalTax = vatInGross(price, vatRate);
  return { totalNet: price.sub(totalTax), totalTax };
}

const scheme = (standard: boolean) =>
  standard ? VehicleTaxScheme.STANDARD : VehicleTaxScheme.MARGIN;

function unconfirmedPurchaseId(purchase: SalePurchaseTax | null) {
  return isTaxUnconfirmed(purchase) ? purchase!.purchaseId : null;
}

/** A sale past DRAFT froze its figures and its invoice (AUT-2946). */
function frozenPreview(sale: PreviewSale, costBasis: Prisma.Decimal) {
  const standard = sale.invoice?.tax_mode === InvoiceTaxMode.STANDARD;
  const net =
    sale.invoice &&
    sale.invoice.total_net.sub(sale.invoice.non_revenue_total ?? 0);
  return {
    cost_basis_preview: costBasis,
    purchase_price_preview: sale.purchase_price_snapshot,
    margin_vat_preview: sale.margin_vat_snapshot,
    purchase_price_missing: false,
    tax_scheme_preview: scheme(standard),
    vehicle_tax_scheme: vehicleTaxScheme(sale.vehicle),
    tax_unconfirmed_purchase_id: null,
    net_price_preview: standard ? net : null,
    vat_preview: standard ? sale.invoice!.total_tax : null,
    gross_profit_preview: net ? net.sub(costBasis) : null,
  };
}

/** Net and VAT of a standard sale; a tax-free case (AUT-3330) has no VAT, so the price is the net. */
function standardFigures(
  sale: PreviewSale,
  vatRate: Prisma.Decimal,
  lineTotals: NetAndVat | null | undefined,
): NetAndVat {
  if (isTaxFreeCase(sale.tax_case)) {
    return singlePriceFigures(sale.sale_price, new Prisma.Decimal(0));
  }
  return lineTotals ?? singlePriceFigures(sale.sale_price, vatRate);
}

/**
 * Figures of the sale page. A draft reads the current stock cycle: margin stock deducts the purchase price
 * from the VAT base (AUT-3568), a standard-VAT sale shows net, VAT and gross (AUT-3579). Profit is net
 * sale minus net cost. Without a purchase price there is no VAT on the margin and no invoice.
 */
export function buildSalePreview(input: {
  sale: PreviewSale;
  entries: LedgerEntries;
  purchase: SalePurchaseTax | null;
  vatRate: Prisma.Decimal | null;
  /** AUT-4545: net and VAT of a standard sale with lines, from the invoice's own calculation. */
  lineTotals?: NetAndVat | null;
  /** AUT-4240: AT swap, the part of the price the trade-in is not worth. */
  tradeInExcess: Prisma.Decimal;
}) {
  const { sale, entries, purchase, vatRate, lineTotals } = input;
  if (sale.status !== VehicleSaleStatus.DRAFT && sale.cost_basis_snapshot) {
    return frozenPreview(sale, sale.cost_basis_snapshot);
  }
  const purchasePrice = taxPurchasePrice(entries);
  const standard = isStandardSale(sale.vehicle, sale.margin_waived);
  const inputVat = vatRate
    ? deductibleInputVat(purchasePrice, purchase?.facts.tax_basis, vatRate)
    : new Prisma.Decimal(0);
  const costBasis = costBasisOfCurrentCycle(entries).sub(inputVat);
  const marginVat =
    !standard && purchasePrice !== null && vatRate
      ? marginVatGross(
          sale.sale_price.sub(input.tradeInExcess),
          purchasePrice,
          vatRate,
        )
      : null;
  const invoiced =
    standard && vatRate ? standardFigures(sale, vatRate, lineTotals) : null;
  const netSale =
    invoiced?.totalNet ?? (marginVat ? sale.sale_price.sub(marginVat) : null);
  return {
    cost_basis_preview: costBasis,
    purchase_price_preview: purchasePrice,
    margin_vat_preview: marginVat,
    purchase_price_missing:
      sale.status === VehicleSaleStatus.DRAFT && purchasePrice === null,
    tax_scheme_preview: scheme(standard),
    vehicle_tax_scheme: vehicleTaxScheme(sale.vehicle),
    tax_unconfirmed_purchase_id: unconfirmedPurchaseId(purchase),
    net_price_preview: invoiced?.totalNet ?? null,
    vat_preview: invoiced?.totalTax ?? null,
    gross_profit_preview:
      purchasePrice !== null && netSale ? netSale.sub(costBasis) : null,
  };
}
