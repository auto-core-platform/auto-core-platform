import { useTranslation } from "react-i18next"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { BrandTypeFilter } from "./brand-list-filter"

interface BrandListFiltersProps {
    search: string
    onSearchChange: (value: string) => void
    type: BrandTypeFilter
    onTypeChange: (value: BrandTypeFilter) => void
}

export function BrandListFilters({ search, onSearchChange, type, onTypeChange }: BrandListFiltersProps) {
    const { t } = useTranslation("settings")
    return (
        <div className="flex flex-1 flex-col gap-2 sm:flex-row">
            <Input
                type="search"
                className="min-h-11 sm:max-w-xs"
                value={search}
                placeholder={t("brands.filters.search")}
                aria-label={t("brands.filters.search")}
                onChange={(event) => onSearchChange(event.target.value)}
            />
            <Select value={type} onValueChange={(value) => onTypeChange(value as BrandTypeFilter)}>
                <SelectTrigger className="min-h-11 sm:w-52" aria-label={t("brands.filters.typeAria")}>
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">{t("brands.filters.typeAll")}</SelectItem>
                    <SelectItem value="vehicle">{t("brands.table.vehicleMakeBadge")}</SelectItem>
                    <SelectItem value="part">{t("brands.table.partManufacturerBadge")}</SelectItem>
                </SelectContent>
            </Select>
        </div>
    )
}
