import { BadRequestException } from '@nestjs/common';

/** AUT-2757: the vendor is not assigned the article's brand (400; vendorName, brandName, itemNo). */
export const VENDOR_BRAND_NOT_SUPPORTED = 'VENDOR_BRAND_NOT_SUPPORTED';

/** AUT-4351: a supplier without assigned brands is not restricted. */
export function vendorCarriesBrand(
  supportedBrands: ReadonlyArray<{ id: number | string }>,
  brandId: number | string | null,
): boolean {
  return (
    supportedBrands.length === 0 ||
    supportedBrands.some((brand) => brand.id === brandId)
  );
}

interface BrandedArticle {
  sku: string;
  brand_id: number | string | null;
  brand: { name: string } | null;
}

/** AUT-4351: a part of another brand is a warning; the order goes through once the user confirmed it. */
export function assertOtherBrandsConfirmed(
  vendor: {
    name: string;
    supportedBrands: ReadonlyArray<{ id: number | string }>;
  },
  articles: ReadonlyArray<BrandedArticle>,
  confirmed: boolean | undefined,
): void {
  if (confirmed) return;
  const others = articles.filter(
    (article) =>
      article.brand &&
      !vendorCarriesBrand(vendor.supportedBrands, article.brand_id),
  );
  if (others.length === 0) return;
  const brandName = [...new Set(others.map((a) => a.brand!.name))].join(', ');
  const itemNo = [...new Set(others.map((a) => a.sku))].join(', ');
  throw new BadRequestException({
    code: VENDOR_BRAND_NOT_SUPPORTED,
    message: `Vendor ${vendor.name} is not assigned the brand ${brandName} (part ${itemNo}). Order anyway or add the brand at the supplier.`,
    vendorName: vendor.name,
    brandName,
    itemNo,
  });
}
