import { describe, expect, it } from "vitest";
import type { InventoryStockByLocation } from "@/api/types";
import {
  buildShipSourceOptions,
  pickDefaultShipSource,
} from "./ship-source-options";

function stock(
  id: string,
  onHand: number,
  reserved = 0,
): InventoryStockByLocation {
  return {
    location_id: id,
    location_code: id.toUpperCase(),
    location_name: `Fach ${id}`,
    quantity_on_hand: onHand,
    quantity_reserved: reserved,
    last_movement_at: null,
  };
}

describe("buildShipSourceOptions", () => {
  it("keeps only bins with available stock, largest first", () => {
    const options = buildShipSourceOptions([
      stock("a", 2),
      stock("b", 5, 5),
      stock("c", 8),
    ]);
    expect(
      options.map((option) => [option.locationId, option.available]),
    ).toEqual([
      ["c", 8],
      ["a", 2],
    ]);
  });

  it("returns nothing when the article has no stock", () => {
    expect(buildShipSourceOptions([])).toEqual([]);
  });
});

describe("pickDefaultShipSource", () => {
  const options = buildShipSourceOptions([stock("a", 2), stock("c", 8)]);

  it("prefers the default bin of the article when it holds stock", () => {
    expect(pickDefaultShipSource(options, ["a"])).toBe("a");
  });

  it("falls back to the bin with the most stock", () => {
    expect(pickDefaultShipSource(options, ["gone"])).toBe("c");
  });

  it("picks the only bin", () => {
    expect(
      pickDefaultShipSource(buildShipSourceOptions([stock("a", 3)]), []),
    ).toBe("a");
  });

  it("picks nothing without stock", () => {
    expect(pickDefaultShipSource([], ["a"])).toBeNull();
  });
});
