import { grossFromNet, netFromGross } from '../margin-rule/vat-price.js';
import type { SupplierPriceListMatchContext } from './supplier-price-list-import.logic.js';
import type { ImportJobOptions } from './import.types.js';

/** The file's UVP as net and gross price; the offer stores it including VAT. */
export function rrpPrices(
  rrp: number | null,
  revenueGroupId: number | null | undefined,
  context: SupplierPriceListMatchContext,
  options: ImportJobOptions | undefined,
): { taxRate: number; net: number | null; gross: number | null } {
  const taxRate = context.taxRateFor?.(revenueGroupId) ?? 0;
  if (rrp == null || rrp <= 0) {
    return { taxRate, net: null, gross: rrp };
  }
  return options?.rrp_is_net
    ? {
        taxRate,
        net: Math.round(rrp * 100) / 100,
        gross: grossFromNet(rrp, taxRate),
      }
    : {
        taxRate,
        net: netFromGross(rrp, taxRate),
        gross: Math.round(rrp * 100) / 100,
      };
}
