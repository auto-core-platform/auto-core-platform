import type { Prisma } from '@prisma/client';
import { loadShopSuppliesSettings } from '../invoices/shop-supplies.helpers.js';
import { loadLineTaxContext } from '../invoices/line-tax-rate.js';
import type { EstimatePricing } from './workshop-estimate-lines.helpers.js';

export async function loadEstimatePricing(
  db: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
): Promise<EstimatePricing> {
  const [shopSupplies, tax] = await Promise.all([
    loadShopSuppliesSettings(db, tenantId, siteId),
    loadLineTaxContext(db, tenantId, siteId),
  ]);
  return { shopSupplies, tax };
}
