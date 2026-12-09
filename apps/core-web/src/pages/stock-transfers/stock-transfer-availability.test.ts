import { describe, expect, it } from "vitest";
import {
  availabilityByItem,
  exceedsAvailable,
  sortByAvailability,
} from "./stock-transfer-availability";

describe("stock transfer availability helpers", () => {
  const available = availabilityByItem([
    { catalog_item_id: "a", quantity_available: 0 },
    { catalog_item_id: "b", quantity_available: 4 },
    { catalog_item_id: "c", quantity_available: 0 },
  ]);

  it("is unknown without data", () => {
    expect(availabilityByItem(undefined)).toBeUndefined();
    const items = [{ id: "a" }, { id: "b" }];
    expect(sortByAvailability(items, undefined)).toBe(items);
  });

  it("puts parts with stock first and keeps the search order otherwise", () => {
    expect(
      sortByAvailability(
        [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }],
        available,
      ).map((i) => i.id),
    ).toEqual(["b", "a", "c", "d"]);
  });

  it("warns only for a quantity above known stock", () => {
    expect(exceedsAvailable("5", 4)).toBe(true);
    expect(exceedsAvailable("4", 4)).toBe(false);
    expect(exceedsAvailable("1", 0)).toBe(true);
    expect(exceedsAvailable("100", undefined)).toBe(false);
    expect(exceedsAvailable("", 4)).toBe(false);
    expect(exceedsAvailable("abc", 4)).toBe(false);
  });
});
