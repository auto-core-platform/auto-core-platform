import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useInventory } from '@/api/inventory'
import { useAddInventoryCountLine } from '@/api/inventory-counts'
import { isNetworkError } from '@/api/network-error'
import { useLocations } from '@/api/locations'
import { BinPicker } from '@/components/inventory/BinPicker'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { localizedQuantityText, parseQuantityText, quantityInputProps, useQuantityReason } from '@/components/inventory/quantity-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { COUNTABLE_LOCATION_TYPES } from './inventory-count-logic'

export type PickedItem = { id: string; sku: string; name: string; unit?: string }

function ItemSearch({ picked, onPick }: { picked: PickedItem | null; onPick: (item: PickedItem | null) => void }) {
  const { t } = useTranslation('inventory')
  const [query, setQuery] = useState('')
  const { data, isFetching } = useInventory({ search: query, pageSize: 8 }, { enabled: query.trim().length > 0 && !picked })
  if (picked) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border border-input px-3 py-2 text-sm" data-testid="inventory-count-add-item">
        <span className="min-w-0 truncate">
          <span className="font-medium">{picked.sku}</span> <span className="text-muted-foreground">{picked.name}</span>
        </span>
        <button type="button" className="inline-flex min-h-11 shrink-0 items-center rounded-md px-2 text-sm hover:bg-muted/50" onClick={() => onPick(null)}>
          {t('inventoryCounts.addLine.changeItem')}
        </button>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <Input
        id="inventory-count-add-item-search"
        className="min-h-11"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t('inventoryCounts.addLine.itemSearchPlaceholder')}
      />
      {query.trim().length > 0 ? (
        <div className="max-h-48 overflow-y-auto rounded-md border border-border">
          {isFetching ? <p className="px-3 py-2 text-sm text-muted-foreground">{t('shared.searching')}</p> : null}
          {(data?.data ?? []).map((item) => (
            <button
              key={item.id}
              type="button"
              className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50"
              onClick={() => onPick({ id: item.id, sku: item.sku, name: item.name, unit: item.unit })}
            >
              <span className="font-medium">{item.sku}</span>
              <span className="truncate text-muted-foreground">{item.name}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

type DialogProps = { countId: string; open: boolean; onOpenChange: (open: boolean) => void; initialItem?: PickedItem | null }

/** Adds a found item to a running count: item, bin and counted quantity in one step; the line is marked as a web addition. */
export function InventoryCountAddLineDialog({ countId, open, onOpenChange, initialItem = null }: DialogProps) {
  const { t, i18n } = useTranslation(['inventory', 'common'])
  const add = useAddInventoryCountLine(countId)
  const { data: locations = [] } = useLocations({ enabled: open })
  const bins = useMemo(() => locations.filter((location) => COUNTABLE_LOCATION_TYPES.includes(location.type)), [locations])
  const [item, setItem] = useState<PickedItem | null>(initialItem)
  const [locationId, setLocationId] = useState('')
  const [quantity, setQuantity] = useState('')

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setItem(null)
      setLocationId('')
      setQuantity('')
    }
    onOpenChange(next)
  }

  const plainQuantity = localizedQuantityText(quantity, i18n.language)
  const quantityReason = useQuantityReason()(plainQuantity, { unit: item?.unit, rule: 'nonNegative' })
  const submit = () => {
    const parsed = quantityReason ? null : parseQuantityText(plainQuantity)
    if (!item) return void toast.error(t('inventory:inventoryCounts.addLine.pickItem'))
    if (!locationId) return void toast.error(t('inventory:inventoryCounts.addLine.pickBinFirst'))
    if (parsed == null) return void toast.error(t('inventory:inventoryCounts.addLine.invalidQuantity'))
    add.mutate(
      { catalogItemId: item.id, locationId, quantity: parsed },
      {
        onSuccess: () => handleOpenChange(false),
        onError: (error) =>
          toast.error(isNetworkError(error) ? t('inventory:inventoryCounts.queue.notSent') : getErrorMessage(error, t('inventory:inventoryCounts.errors.addLineFailed'))),
      },
    )
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent fullScreenOnPhone className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('inventory:inventoryCounts.addLine.title')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="inventory-count-add-item-search" className={REQUIRED_LABEL_CLASS}>{t('inventory:inventoryCounts.addLine.item')}</Label>
            <ItemSearch picked={item} onPick={setItem} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="inventory-count-add-bin" className={REQUIRED_LABEL_CLASS}>{t('inventory:inventoryCounts.addLine.bin')}</Label>
            <BinPicker
              id="inventory-count-add-bin"
              ariaLabel={t('inventory:inventoryCounts.addLine.bin')}
              placeholder={t('inventory:inventoryCounts.addLine.pickBin')}
              value={locationId}
              onChange={setLocationId}
              locations={bins}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="inventory-count-add-quantity" className={REQUIRED_LABEL_CLASS}>{t('inventory:inventoryCounts.addLine.quantity')}</Label>
            <Input
              id="inventory-count-add-quantity"
              className="min-h-11"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              {...quantityInputProps({ text: quantity, reason: quantityReason, reasonId: 'inventory-count-add-reason' })}
            />
          </div>
        </div>
        <DialogFooter className="max-sm:gap-2">
          <Button variant="outline" className="max-sm:min-h-11" onClick={() => handleOpenChange(false)}>
            {t('common:actions.cancel')}
          </Button>
          <div className="flex flex-col gap-1 sm:items-end">
            <Button
              className="max-sm:min-h-11"
              disabled={add.isPending || Boolean(quantityReason)}
              aria-describedby={disabledReasonDescribedBy('inventory-count-add-reason', quantityReason)}
              onClick={submit}
            >
              {t('inventory:inventoryCounts.addLine.submit')}
            </Button>
            <DisabledReason id="inventory-count-add-reason" reason={quantityReason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
