import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { cn } from '@/lib/utils'
import type { useSkuCheck } from './use-sku-check'

/** "Similar item exists" under the part number; the same brand is a warning that needs a tick (AUT-3130). */
export function SimilarSkuHint({ state, onOpen }: { state: ReturnType<typeof useSkuCheck>; onOpen: () => void }) {
    const { t } = useTranslation('inventory')
    const quantityWithUnit = useQuantityWithUnit()
    const { match, sameBrand, confirmed, confirmMissing, setConfirmed } = state
    if (!match) return null
    return (
        <div
            className={cn(
                'min-w-0 rounded-md border p-3 text-sm',
                sameBrand ? 'border-destructive text-destructive' : 'text-muted-foreground',
            )}
        >
            <p id="sku-similar" role={sameBrand ? 'alert' : 'status'} className="break-words">
                {t(sameBrand ? 'addItemDialog.skuSimilarSameBrand' : 'addItemDialog.skuSimilar', {
                    sku: match.sku,
                    quantity: quantityWithUnit(match.quantityAvailable, match.unit),
                })}
            </p>
            <Link
                className="inline-flex min-h-11 items-center font-medium underline"
                to={`/inventory/${match.itemId}/ledger?sku=${encodeURIComponent(match.sku)}`}
                onClick={onOpen}
            >
                {t('addItemDialog.skuExistsOpen')}
            </Link>
            {sameBrand ? (
                <>
                    <Label htmlFor="sku-similar-confirm" className="flex min-h-11 items-center gap-2 text-foreground">
                        <Checkbox
                            id="sku-similar-confirm"
                            checked={confirmed}
                            onCheckedChange={(next) => setConfirmed(next === true)}
                            aria-required
                            aria-invalid={confirmMissing || undefined}
                            aria-describedby={confirmMissing ? 'sku-similar-confirm-error' : 'sku-similar'}
                        />
                        {t('addItemDialog.skuSimilarConfirm')}
                    </Label>
                    {confirmMissing ? (
                        <p id="sku-similar-confirm-error" role="alert">
                            {t('addItemDialog.skuSimilarConfirmMissing')}
                        </p>
                    ) : null}
                </>
            ) : null}
        </div>
    )
}
