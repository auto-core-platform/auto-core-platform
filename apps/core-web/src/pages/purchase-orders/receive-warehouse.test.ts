import { describe, expect, it } from "vitest";
import type { StorageLocation } from "@/api/locations";
import { defaultReceiveWarehouseId, isSpecialWarehouse } from "./receive-warehouse";

const wh = (id: string, code: string, name: string) =>
  ({ id, code, name, type: "warehouse" }) as StorageLocation;
const parts = wh("wh-parts", "WH-VIE-01", "Main Showroom (Vienna)");
const tire = wh("wh-tire", "WH-TIRE-01", "Tire Hotel (Basement)");
const other = wh("wh-other", "WH-VIE-02", "Zentrallager");

describe("receive warehouse default", () => {
  it("flags the tire hotel as special", () => {
    expect(isSpecialWarehouse(tire)).toBe(true);
    expect(isSpecialWarehouse(parts)).toBe(false);
  });
  it("preselects the only general warehouse, never the tire hotel", () => {
    expect(defaultReceiveWarehouseId([tire, parts], null)).toBe("wh-parts");
  });
  it("prefers the last chosen warehouse", () => {
    expect(defaultReceiveWarehouseId([tire, parts, other], "wh-other")).toBe("wh-other");
  });
  it("never preselects a remembered special warehouse", () => {
    expect(defaultReceiveWarehouseId([tire, parts], "wh-tire")).toBe("wh-parts");
  });
  it("does not guess between several general warehouses", () => {
    expect(defaultReceiveWarehouseId([parts, other], "gone")).toBe("");
  });
  it("does not guess when only special warehouses exist", () => {
    expect(defaultReceiveWarehouseId([tire, wh("c", "WH-CUST", "Kundenregal")], null)).toBe("");
  });
});
