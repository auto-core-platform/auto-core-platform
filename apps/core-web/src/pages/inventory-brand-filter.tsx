import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

/** The brand filter of the parts list (`filter_brand`, e.g. from a dashboard segment): visible and removable. */
export function InventoryBrandFilterChip({ brand, onRemove }: { brand: string | undefined; onRemove: () => void }) {
    const { t } = useTranslation('inventory')
    if (!brand) return null
    return (
        <div className="mb-4 flex items-center gap-2">
            <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onRemove}
                className="h-11 px-2.5 md:h-8"
                aria-label={t('partsList.brandFilterRemove')}
                data-testid="inventory-brand-filter-chip"
                data-action-exempt="ui-state"
            >
                <span>{t('partsList.brandFilterChip', { brand })}</span>
                <X className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
            </Button>
        </div>
    )
}
