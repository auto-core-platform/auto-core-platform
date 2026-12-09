import type { LegalEntityRecord } from "@/api/site-admin";

type FooterSource = Pick<
  LegalEntityRecord,
  "name" | "address_street" | "address_zip" | "address_city" | "vat_id"
>;

function clean(value: string | null | undefined): string {
  return (value ?? "").trim();
}

/**
 * The footer is free text pre-filled from the seller data. It counts as derived when it still contains at least one
 * current seller value; it is stale when another current value is missing (e.g. the street was changed afterwards).
 */
export function isFooterTextStale(
  footerText: string,
  entity: FooterSource,
): boolean {
  const footer = footerText.toLowerCase();
  if (footer.trim() === "") return false;
  const zipCity = [clean(entity.address_zip), clean(entity.address_city)]
    .filter(Boolean)
    .join(" ");
  const values = [
    clean(entity.name),
    clean(entity.address_street),
    zipCity,
    clean(entity.vat_id),
  ].filter(Boolean);
  const present = values.filter((value) => footer.includes(value.toLowerCase()));
  return present.length > 0 && present.length < values.length;
}
