import * as React from "react"

import { useBrands } from "@/api/brands"
import type { Brand } from "@/api/types"
import { AddBrandDialog } from "@/components/AddBrandDialog"
import { BrandListFilters } from "@/components/BrandListFilters"
import { BrandTable } from "@/components/BrandTable"
import { filterBrands, type BrandTypeFilter } from "@/components/brand-list-filter"
import { SettingsTabLoadingState } from "@/components/settings/settings-tab-shared"

export function BrandsSection() {
    const { data: brands, isLoading } = useBrands({ includeInactive: true })
    const [editingBrand, setEditingBrand] = React.useState<Brand | null>(null)
    const [search, setSearch] = React.useState("")
    const [type, setType] = React.useState<BrandTypeFilter>("all")
    const visibleBrands = React.useMemo(() => filterBrands(brands ?? [], search, type), [brands, search, type])

    return (
        <div className="p-4 sm:p-6 bg-card border rounded-lg shadow-sm">
            <div className="flex justify-between mb-6 gap-3 max-sm:flex-col">
                <BrandListFilters search={search} onSearchChange={setSearch} type={type} onTypeChange={setType} />
                <AddBrandDialog brand={editingBrand} onClose={() => setEditingBrand(null)} />
            </div>
            {isLoading ? (
                <SettingsTabLoadingState className="py-12" />
            ) : (
                <BrandTable brands={visibleBrands} allBrands={brands ?? []} onEdit={setEditingBrand} />
            )}
        </div>
    )
}
