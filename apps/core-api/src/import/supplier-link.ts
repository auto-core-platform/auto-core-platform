/**
 * The supplier's article links (AUT-4668). One number may point at one part per brand, so a write
 * takes over only the link of the same part or brand and leaves another brand's link alone.
 */
import type { Prisma } from '@prisma/client';
import { ApplyRowStaleError } from './import-apply.errors.js';

export const SUPPLIER_LINK_SELECT = {
  id: true,
  vendor_article_no: true,
  catalog_item_id: true,
  last_cost: true,
  last_rrp: true,
  catalog_item: { select: { brand_id: true } },
} satisfies Prisma.VendorArticleSelect;

export type SupplierLink = Prisma.VendorArticleGetPayload<{
  select: typeof SUPPLIER_LINK_SELECT;
}>;

export type LinkTarget = { id: string; brandId: number | null };

export type SupplierLinkWrite = {
  /** The link that is moved or refreshed; undefined for a new one. */
  id: string | undefined;
  data: {
    tenant_id: string;
    vendor_id: string;
    catalog_item_id: string;
    vendor_article_no: string;
    last_cost: number | null;
    last_rrp: number | null;
  };
};

/** Among the links of one number: the part's own, else one that is not another brand's. */
export function pickSupplierLink(
  sameNumber: SupplierLink[],
  target: LinkTarget,
): SupplierLink | undefined {
  const brandOf = (link: SupplierLink) => link.catalog_item.brand_id;
  return (
    sameNumber.find((link) => link.catalog_item_id === target.id) ??
    sameNumber.find((link) => brandOf(link) === target.brandId) ??
    sameNumber.find((link) => brandOf(link) === null || target.brandId === null)
  );
}

/** Points the number at the part and returns the link it replaced. */
export async function writeSupplierLink(
  tx: Prisma.TransactionClient,
  input: {
    tenant_id: string;
    vendor_id: string;
    vendor_article_no: string;
    target: LinkTarget;
    last_cost: number | null;
    last_rrp: number | null;
  },
): Promise<SupplierLink | undefined> {
  const { target, tenant_id, vendor_id, ...fields } = input;
  const sameNumber = await tx.vendorArticle.findMany({
    where: {
      tenant_id: input.tenant_id,
      vendor_id: input.vendor_id,
      vendor_article_no: {
        equals: input.vendor_article_no,
        mode: 'insensitive',
      },
    },
    select: SUPPLIER_LINK_SELECT,
  });
  const existing = pickSupplierLink(sameNumber, target);
  const data = {
    ...fields,
    catalog_item_id: target.id,
    vendor_article_no: existing?.vendor_article_no ?? input.vendor_article_no,
  };
  if (existing) {
    await tx.vendorArticle.update({ where: { id: existing.id }, data });
  } else {
    await tx.vendorArticle.create({
      data: { tenant_id, vendor_id, ...data },
    });
  }
  return existing;
}

/**
 * Checks the part still has no other brand than the row and gives a part without one the
 * confirmed brand. Returns the part's brand afterwards.
 */
export async function applyRowBrand(
  tx: Prisma.TransactionClient,
  tenantId: string,
  item: { id: string; brand_id: number | null },
  payload: Record<string, unknown>,
): Promise<number | null> {
  const rowBrandId =
    typeof payload.row_brand_id === 'number' ? payload.row_brand_id : null;
  if (rowBrandId === null) return item.brand_id;
  if (item.brand_id !== null && item.brand_id !== rowBrandId) {
    throw new ApplyRowStaleError(
      'Marke des Teils wurde seit der Vorschau geändert',
    );
  }
  if (item.brand_id !== null || payload.assign_brand_id !== rowBrandId) {
    return item.brand_id;
  }
  await tx.catalogItem.update({
    where: { id: item.id, tenant_id: tenantId },
    data: { brand_id: rowBrandId },
  });
  return rowBrandId;
}
