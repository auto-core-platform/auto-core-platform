import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { ColumnFiltersState, OnChangeFn } from '@tanstack/react-table'
import { useLocations } from '@/api/locations'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export function InventoryLocationFilter({
    columnFilters,
    setColumnFilters,
}: {
    columnFilters: ColumnFiltersState
    setColumnFilters: OnChangeFn<ColumnFiltersState>
}) {
    const { t } = useTranslation('inventory')
    const { data: locations } = useLocations()

    const warehouseLocations = React.useMemo(
        () => (locations ?? []).filter((location) => location.type === 'warehouse'),
        [locations],
    )

    const locationFilterValue = columnFilters.find((filter) => filter.id === 'location')?.value as
        | string
        | undefined

    const handleLocationFilter = (value: string) => {
        setColumnFilters((previous: ColumnFiltersState) => {
            const without = previous.filter((filter) => filter.id !== 'location')
            if (value === '_all') return without
            return [...without, { id: 'location', value }]
        })
    }

    return (
        <div className="mb-4 flex items-center gap-2">
            <Select value={locationFilterValue ?? '_all'} onValueChange={handleLocationFilter}>
                <SelectTrigger className="h-8 w-[260px]" aria-label={t('partsList.locationAria')}>
                    <SelectValue placeholder={t('partsList.allLocations')} />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="_all">{t('partsList.allLocations')}</SelectItem>
                    {warehouseLocations.map((location) => (
                        <SelectItem key={location.id} value={location.id}>
                            {location.name}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    )
}
