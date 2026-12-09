import { describe, expect, it } from "vitest";
import type { PurchaseOrderItem } from "@/api/types";
import { allRemaining, hasReceiveQuantity, remainingOf } from "./receive-quantities";

const item = (id: string, quantity: number, quantity_received: number) =>
  ({ id, quantity, quantity_received }) as PurchaseOrderItem;

describe("receive quantities", () => {
  it("fills only open lines with their remainder", () => {
    const items = [item("a", 10, 4), item("b", 3, 3), item("c", 2.5, 0)];
    expect(remainingOf(items[0])).toBe(6);
    expect(allRemaining(items)).toEqual({ a: 6, c: 2.5 });
  });

  it("yields no quantities for a fully received order", () => {
    expect(allRemaining([item("a", 3, 3)])).toEqual({});
  });

  it("requires at least one positive quantity", () => {
    expect(hasReceiveQuantity({})).toBe(false);
    expect(hasReceiveQuantity({ a: 0 })).toBe(false);
    expect(hasReceiveQuantity({ a: 0, b: 1 })).toBe(true);
  });
});
