import { isFractionalUnit } from "@/features/workshop/pick-units";

/** German notation: "1.000" is one thousand (dots group thousands), the comma starts up to 3 decimals. */
const GERMAN = /^(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)?(?:,\d{0,3})?$/;
/** A dot that cannot be a thousands separator is a decimal point ("2.5", "0.125"). */
const DOT_DECIMAL = /^(?:\d*\.\d{0,2}|0?\.\d{3})$/;

/** A typed quantity as a number, or null when it is empty, negative, ambiguous or unreadable. */
export function parseQuantityInput(raw: string): number | null {
  const text = raw.trim();
  if (!/\d/.test(text)) return null;
  if (GERMAN.test(text)) return Number(text.replace(/\./g, "").replace(",", "."));
  return DOT_DECIMAL.test(text) ? Number(text) : null;
}

export type QuantityError = "quantityInvalid" | "quantityWholeOnly";

export type QuantityCheck = { value: number; error: null } | { value: null; error: QuantityError };

/**
 * A quantity above zero that fits the unit of the part; the value is never corrected silently.
 * `accepted` is a quantity the order already holds, which stays valid even with fractions.
 */
export function checkQuantity(raw: string, unit: string | null | undefined, accepted?: number): QuantityCheck {
  const value = parseQuantityInput(raw);
  if (value === null || value <= 0) return { value: null, error: "quantityInvalid" };
  if (!isFractionalUnit(unit) && !Number.isInteger(value) && value !== accepted) {
    return { value: null, error: "quantityWholeOnly" };
  }
  return { value, error: null };
}
