import * as React from "react";
import type { LegalEntityRecord } from "@/api/site-admin";

export type FooterSource = Pick<
  LegalEntityRecord,
  "id" | "name" | "address_street" | "address_zip" | "address_city" | "vat_id"
>;

function clean(value: string | null | undefined): string {
  return (value ?? "").trim();
}

/** The seller values a footer is typically composed from: name, street, "ZIP city", UID. */
export function sellerFooterValues(entity: FooterSource): string[] {
  const zipCity = [clean(entity.address_zip), clean(entity.address_city)]
    .filter(Boolean)
    .join(" ");
  return [
    clean(entity.name),
    clean(entity.address_street),
    zipCity,
    clean(entity.vat_id),
  ].filter(Boolean);
}

function footerSegments(footerText: string): string[] {
  return footerText
    .split(/\s*[·|•,;–—]\s*/)
    .map((segment) => segment.replace(/^uid[:\s]+/i, "").trim().toLowerCase())
    .filter(Boolean);
}

/** Seller values that were replaced by `next` and still stand as a whole segment in `footerText`. */
export function outdatedFooterValues(
  footerText: string,
  replacedValues: readonly string[],
  entity: FooterSource,
): string[] {
  const current = new Set(sellerFooterValues(entity).map((v) => v.toLowerCase()));
  const segments = new Set(footerSegments(footerText));
  return replacedValues.filter((value) => {
    const key = value.toLowerCase();
    return !current.has(key) && segments.has(key);
  });
}

/**
 * Collects seller values that were replaced while this form was open (name, street, ZIP/city, UID). Only a value that
 * was edited and is still contained in the footer makes it stale, so deliberate free-text footers never warn.
 */
export function useReplacedSellerValues(entity: FooterSource): string[] {
  const [replaced, setReplaced] = React.useState<string[]>([]);
  const previous = React.useRef<FooterSource>(entity);
  React.useEffect(() => {
    const before = previous.current;
    previous.current = entity;
    if (before.id !== entity.id) {
      setReplaced([]);
      return;
    }
    const now = new Set(sellerFooterValues(entity));
    const gone = sellerFooterValues(before).filter((value) => !now.has(value));
    if (gone.length > 0) {
      setReplaced((current) => [...new Set([...current, ...gone])]);
    }
  }, [entity]);
  return replaced;
}
