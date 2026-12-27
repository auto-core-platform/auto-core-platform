import { describe, expect, it } from "vitest";
import type { InventoryStockByLocation } from "@/api/types";
import {
  buildShipSourceOptions,
  isSplitValid,
  pickDefaultShipSource,
  splitAssigned,
  suggestShipSplit,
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
    transfer_reservations: [],
  };
}

const BINS = new Set(["a", "b", "c"]);

describe("buildShipSourceOptions", () => {
  it("offers what this transfer reserved itself, not what another one holds (AUT-3548)", () => {
    const held = (id: string, transferId: string) => ({
      ...stock(id, 1, 1),
      transfer_reservations: [{ transfer_id: transferId, transfer_number: "TR-1", quantity: 1 }],
    });

    const options = buildShipSourceOptions([held("a", "t-1"), held("b", "t-2")], BINS, "t-1");

    expect(options.map((o) => [o.locationId, o.available])).toEqual([["a", 1]]);
  });

  it("keeps only bins with available stock, largest first", () => {
    const options = buildShipSourceOptions(
      [stock("a", 2), stock("b", 5, 5), stock("c", 8)],
      BINS, "t-1");
    expect(
      options.map((option) => [option.locationId, option.available]),
    ).toEqual([
      ["c", 8],
      ["a", 2],
    ]);
  });

  it("returns nothing when the article has no stock", () => {
    expect(buildShipSourceOptions([], BINS, "t-1")).toEqual([]);
  });

  it("drops stock on locations that are not bins", () => {
    const options = buildShipSourceOptions(
      [stock("wh", 50), stock("a", 2)],
      BINS, "t-1");
    expect(options.map((option) => option.locationId)).toEqual(["a"]);
    expect(pickDefaultShipSource(options, [])).toBe("a");
  });
});

describe("pickDefaultShipSource", () => {
  const options = buildShipSourceOptions([stock("a", 2), stock("c", 8)], BINS, "t-1");

  it("prefers the default bin of the article when it holds stock", () => {
    expect(pickDefaultShipSource(options, ["a"])).toBe("a");
  });

  it("falls back to the bin with the most stock", () => {
    expect(pickDefaultShipSource(options, ["gone"])).toBe("c");
  });

  it("picks the only bin", () => {
    expect(
      pickDefaultShipSource(buildShipSourceOptions([stock("a", 3)], BINS, "t-1"), []),
    ).toBe("a");
  });

  it("picks nothing without stock", () => {
    expect(pickDefaultShipSource([], ["a"])).toBeNull();
  });
});

describe("suggestShipSplit (AUT-3547)", () => {
  const twoBins = buildShipSourceOptions([stock("a", 3), stock("b", 3)], BINS, "t-1");
  const threeBins = buildShipSourceOptions(
    [stock("a", 1), stock("b", 4), stock("c", 3)],
    BINS, "t-1");

  it("splits 5 over two bins of 3", () => {
    expect(suggestShipSplit(twoBins, 5, null)).toEqual([
      { locationId: "a", quantity: "3" },
      { locationId: "b", quantity: "2" },
    ]);
  });

  it("uses the fewest bins, the preset one first", () => {
    expect(suggestShipSplit(threeBins, 5, null)).toEqual([
      { locationId: "b", quantity: "4" },
      { locationId: "c", quantity: "1" },
    ]);
    expect(suggestShipSplit(threeBins, 5, "a")).toEqual([
      { locationId: "a", quantity: "1" },
      { locationId: "b", quantity: "4" },
    ]);
  });

  it("proposes nothing when one bin is enough, stock is short or the preset bin is empty", () => {
    expect(suggestShipSplit(threeBins, 4, null)).toBeNull();
    expect(suggestShipSplit(threeBins, 9, null)).toBeNull();
    expect(suggestShipSplit(threeBins, 5, "gone")).toBeNull();
  });
});

describe("isSplitValid (AUT-3547)", () => {
  const rows = (...entries: Array<[string, string]>) =>
    entries.map(([locationId, quantity]) => ({ locationId, quantity }));

  it("accepts decimals that add up exactly", () => {
    expect(isSplitValid(rows(["a", "0.1"], ["b", "0.2"]), "0.300", null)).toBe(true);
  });

  it.each([
    ["too little", rows(["a", "3"], ["b", "1"]), null],
    ["one bin twice", rows(["a", "3"], ["a", "2"]), null],
    ["a row without bin", rows(["a", "3"], ["", "2"]), null],
    ["an empty quantity", rows(["a", "5"], ["b", ""]), null],
    ["the preset bin missing", rows(["a", "3"], ["b", "2"]), "c"],
  ])("rejects %s", (_name, value, preset) => {
    expect(isSplitValid(value, "5.000", preset)).toBe(false);
  });
});

describe("pickDefaultShipSource with a needed quantity", () => {
  const options = buildShipSourceOptions([stock("a", 2), stock("c", 8)], BINS, "t-1");

  it("skips a default bin that cannot cover it when another can", () => {
    expect(pickDefaultShipSource(options, ["a"], 5)).toBe("c");
  });

  it("keeps the default bin when no bin covers it", () => {
    expect(pickDefaultShipSource(options, ["a"], 20)).toBe("a");
  });
});

describe('split quantities in German writing (AUT-3541)', () => {
  it('adds up "1.200" and "300" to the approved 1500, and proposes decimals with a comma', () => {
    const rows = [
      { locationId: 'a', quantity: '1.200' },
      { locationId: 'b', quantity: '300' },
    ]

    expect(splitAssigned(rows)).toBe(1500)
    expect(isSplitValid(rows, '1500.000', null)).toBe(true)
    expect(
      suggestShipSplit(
        [
          { locationId: 'a', code: 'A', name: 'A', available: 1.125 },
          { locationId: 'b', code: 'B', name: 'B', available: 1 },
        ],
        2.125,
        null,
      )?.map((row) => row.quantity),
    ).toEqual(['1,125', '1'])
  })
})
