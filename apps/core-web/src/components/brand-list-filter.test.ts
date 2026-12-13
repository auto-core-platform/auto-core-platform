import { describe, expect, it } from "vitest"
import type { Brand } from "@/api/types"
import { filterBrands } from "./brand-list-filter"

const brand = (id: number, name: string, isVehicleMake: boolean, isPartManufacturer: boolean): Brand => ({
    id,
    name,
    isVehicleMake,
    isPartManufacturer,
    isActive: true,
    createdAt: "",
    updatedAt: "",
})

const BRANDS = [brand(1, "Škoda", true, false), brand(2, "Bosch", false, true), brand(3, "Audi", true, true)]

describe("filterBrands", () => {
    it("finds an accented name with an unaccented search, ignoring case and spaces", () => {
        expect(filterBrands(BRANDS, "  SKODA ", "all").map((b) => b.id)).toEqual([1])
    })

    it("filters by type", () => {
        expect(filterBrands(BRANDS, "", "vehicle").map((b) => b.id)).toEqual([1, 3])
        expect(filterBrands(BRANDS, "", "part").map((b) => b.id)).toEqual([2, 3])
    })

    it("combines search and type and can return nothing", () => {
        expect(filterBrands(BRANDS, "bosch", "vehicle")).toEqual([])
    })
})
