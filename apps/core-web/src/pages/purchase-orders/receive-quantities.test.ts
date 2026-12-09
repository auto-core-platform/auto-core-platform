import { describe, expect, it } from "vitest";
import type { PurchaseOrderItem } from "@/api/types";
import { allRemaining, hasReceiveQuantity } from "./receive-quantities";
import { openRemainder } from "./ReceiveQuantityInput";

const item = (id: string, quantity: number, quantity_received: number) =>
  ({ id, quantity, quantity_received }) as PurchaseOrderItem;

describe("receive quantities", () => {
  it("fills only open lines with their remainder", () => {
    const items = [item("a", 10, 4), item("b", 3, 3), item("c", 2.5, 0)];
    expect(openRemainder(items[0])).toBe(6);
    expect(allRemaining(items)).toEqual({ a: 6, c: 2.5 });
  });

  it("rounds fractional remainders to three decimals", () => {
    expect(openRemainder(item("x", 2.5, 1.2))).toBe(1.3);
    expect(allRemaining([item("x", 2.5, 1.2)])).toEqual({ x: 1.3 });
  });

  it("yields no quantities for an order without items", () => {
    expect(allRemaining([])).toEqual({});
  });

  it("yields no quantities for a fully received order", () => {
    expect(allRemaining([item("a", 3, 3)])).toEqual({});
  });

  it.each([
    [{}, false],
    [{ a: 0 }, false],
    [{ a: 0, b: 1 }, true],
  ])("requires at least one positive quantity: %j -> %s", (quantities, expected) => {
    expect(hasReceiveQuantity(quantities)).toBe(expected);
  });
});
