import type { Brand } from "@/api/types"

export type BrandTypeFilter = "all" | "vehicle" | "part"

/** Lower-case, accent-free text, so "skoda" finds "Škoda". */
function fold(text: string): string {
    return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
}

export function filterBrands(brands: Brand[], search: string, type: BrandTypeFilter): Brand[] {
    const needle = fold(search.trim())
    return brands.filter((brand) => {
        if (type === "vehicle" && !brand.isVehicleMake) return false
        if (type === "part" && !brand.isPartManufacturer) return false
        return needle === "" || fold(brand.name).includes(needle)
    })
}
