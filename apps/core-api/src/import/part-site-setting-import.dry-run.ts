import { ImportEntityType } from '@prisma/client';
import { skuKey } from '../inventory/catalog-item-sku.js';
import { toStockLevelValues } from '../inventory/catalog-item-stock-level.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ParsedCsv } from './csv-parse.util.js';
import { sliceDryRunRows } from './import-dry-run-slice.util.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  partSiteKey,
  planPartSiteSettingRow,
  type PartSiteSettingPlanContext,
} from './part-site-setting-import.logic.js';

/** All parts and the active sites of the tenant, by the keys the files use. */
export async function loadPartsAndSites(
  prisma: PrismaService,
  tenantId: string,
) {
  const [parts, sites] = await Promise.all([
    prisma.catalogItem.findMany({
      where: { tenant_id: tenantId },
      select: { id: true, sku: true, unit: true, deactivated_at: true },
    }),
    prisma.site.findMany({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true, code: true, timezone: true },
    }),
  ]);
  return {
    partBySku: new Map(parts.map((part) => [skuKey(part.sku), part])),
    siteIdByCode: new Map(sites.map((site) => [site.code, site.id])),
    sites,
  };
}

async function loadContext(
  prisma: PrismaService,
  tenantId: string,
): Promise<PartSiteSettingPlanContext> {
  const { partBySku, siteIdByCode, sites } = await loadPartsAndSites(
    prisma,
    tenantId,
  );
  const levels = await prisma.catalogItemStockLevel.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: sites.map((site) => site.id) },
    },
    select: {
      catalog_item_id: true,
      site_id: true,
      min_quantity: true,
      refill_to: true,
    },
  });
  return {
    partBySku,
    siteIdByCode,
    levelByKey: new Map(
      levels.map((level) => [
        partSiteKey(level.catalog_item_id, level.site_id),
        toStockLevelValues(level),
      ]),
    ),
    seenInFile: new Map(),
  };
}

/** Plans every row of a slice against the stored limits of the active sites. */
export async function planPartSiteSettingDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const rows = sliceDryRunRows(
    input,
    parsed,
    ImportEntityType.PART_SITE_SETTING,
  );
  const ctx = await loadContext(prisma, input.tenantId);
  return rows.plan((rowNo, record) =>
    planPartSiteSettingRow(rowNo, record, input.mapping, ctx),
  );
}
