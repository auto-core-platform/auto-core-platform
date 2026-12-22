import { describe, expect, it } from "vitest";
import { checkQuantity, parseQuantityInput } from "./quantity-input";
import { readReceiveQuantity, readReceiveQuantities, hasInvalidQuantity, quantityTexts } from "./receive-quantities";
import type { PurchaseOrderItem } from "@/api/types";

describe("parseQuantityInput", () => {
  it.each([
    ["1.000", 1000],
    ["1.234,5", 1234.5],
    ["1.000.000", 1000000],
    ["1000", 1000],
    ["10,0", 10],
    ["10.0", 10],
    ["2,5", 2.5],
    ["2.5", 2.5],
    ["0,125", 0.125],
    ["0.125", 0.125],
    [",5", 0.5],
    [" 7 ", 7],
  ])('WHEN "%s" is typed THEN it reads as %d', (raw, expected) => {
    expect(parseQuantityInput(raw)).toBe(expected);
  });

  it.each(["", ",", ".", "abc", "-2", "1,2,3", "10.00,5", "1,2345", "1234.567", "1.00.0"])(
    'WHEN "%s" is typed THEN it is rejected, never guessed',
    (raw) => {
      expect(parseQuantityInput(raw)).toBeNull();
    },
  );
});

describe("checkQuantity", () => {
  it.each(["pcs", "Stk", "Stück", " set ", undefined])("WHEN a fraction is typed for a %s part THEN it is refused", (unit) => {
    expect(checkQuantity("2,5", unit)).toEqual({ value: null, error: "quantityWholeOnly" });
  });

  it.each(["l", "m", "kg", "Liter", "LTR"])("WHEN a fraction is typed for a %s part THEN it is accepted", (unit) => {
    expect(checkQuantity("2,5", unit)).toEqual({ value: 2.5, error: null });
  });

  it("WHEN the order already holds the fraction THEN it stays valid", () => {
    expect(checkQuantity("2,5", "pcs", 2.5)).toEqual({ value: 2.5, error: null });
  });

  it("WHEN zero is typed THEN it is not a quantity", () => {
    expect(checkQuantity("0", "pcs")).toEqual({ value: null, error: "quantityInvalid" });
  });
});

describe("receive fields", () => {
  const items = [
    { id: "a", quantity: 2000, quantity_received: 0 },
    { id: "b", quantity: 10, quantity_received: 0 },
  ] as PurchaseOrderItem[];

  it("WHEN 1.000 and 0 are typed THEN 1000 and nothing are booked", () => {
    const quantities = readReceiveQuantities(items, { a: "1.000", b: "0" });
    expect(quantities).toEqual({ a: 1000, b: 0 });
    expect(hasInvalidQuantity(quantities)).toBe(false);
  });

  it("WHEN one field is unreadable THEN the whole receipt is blocked", () => {
    expect(hasInvalidQuantity(readReceiveQuantities(items, { a: "5", b: "x" }))).toBe(true);
  });

  it("WHEN a piece line still holds a fraction THEN receiving it is refused at the field, as the API would", () => {
    const [legacy] = [{ id: "c", quantity: 2.5, quantity_received: 0 }] as PurchaseOrderItem[];
    expect(readReceiveQuantity(legacy, "2,5").error).toBe("quantityWholeOnly");
  });

  it("WHEN the rest is filled in THEN the text uses the comma without grouping", () => {
    expect(quantityTexts({ a: 1000, b: 2.5 })).toEqual({ a: "1000", b: "2,5" });
  });
});
