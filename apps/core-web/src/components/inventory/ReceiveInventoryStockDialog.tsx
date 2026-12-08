import * as React from 'react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useInventoryItem, useReceiveInventoryStock } from '@/api/inventory'
import { useLocations } from '@/api/locations'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { isDefaultBin, presetReceiveBin } from './default-bin'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'

type ReceiveInventoryStockDialogProps = {
  itemId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultQuantity?: string
}

export function ReceiveInventoryStockDialog({
  itemId,
  open,
  onOpenChange,
  defaultQuantity,
}: ReceiveInventoryStockDialogProps) {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const receiveMutation = useReceiveInventoryStock(itemId)
  const { data: locations } = useLocations({ enabled: open })
  const binLocations = React.useMemo(
    () => (locations ?? []).filter((location) => location.type === 'bin'),
    [locations],
  )
  const { data: item } = useInventoryItem(open ? itemId : '')
  const [pickedId, setPickedId] = React.useState<string | null>(null)
  const presetId = presetReceiveBin(item?.default_locations, binLocations)
  const locationId = pickedId ?? presetId

  React.useEffect(() => {
    if (!open) {
      setPickedId(null)
    }
  }, [open])

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    const quantity = Number(formData.get('quantity'))
    if (!locationId || Number.isNaN(quantity) || quantity <= 0) {
      toast.error(t('dialogs.receiveStock.validationRequired'))
      return
    }

    try {
      await receiveMutation.mutateAsync({ locationId, quantity })
      toast.success(t('dialogs.receiveStock.success'))
      onOpenChange(false)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('dialogs.receiveStock.failed')))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px]">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>{t('dialogs.receiveStock.title')}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label>{t('dialogs.receiveStock.storageBin')}</Label>
              <Select value={locationId} onValueChange={setPickedId}>
                <SelectTrigger className="max-sm:min-h-11">
                  <SelectValue placeholder={t('dialogs.receiveStock.selectBin')} />
                </SelectTrigger>
                <SelectContent>
                  {binLocations.map((location) => (
                    <SelectItem key={location.id} value={location.id}>
                      {location.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {isDefaultBin(item?.default_locations, locationId) ? (
                <p className="text-xs text-muted-foreground">{t('dialogs.receiveStock.defaultBin')}</p>
              ) : null}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="receive-quantity">{t('dialogs.receiveStock.quantity')}</Label>
              <Input
                id="receive-quantity"
                name="quantity"
                defaultValue={defaultQuantity}
                type="number"
                min="0.001"
                step="0.001"
                required
              />
            </div>
          </div>
          <DialogFooter>
            <SubmitButtonPending
              type="submit"
              pending={receiveMutation.isPending}
              label={t('dialogs.receiveStock.submit')}
              className="max-sm:min-h-11"
            />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
