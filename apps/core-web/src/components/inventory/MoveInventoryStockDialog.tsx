import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useInventoryStockByLocation, useMoveInventoryStock } from '@/api/inventory'
import { useLocations } from '@/api/locations'
import type { InventoryItem, InventoryStockByLocation } from '@/api/types'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { getErrorMessage } from '@/lib/error-utils'
import { formatNumber } from '@/lib/format'

type MoveInventoryStockDialogProps = {
  item: Pick<InventoryItem, 'id' | 'sku' | 'name'>
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: () => void
  /** Pre-selected source bin (opened from the per-bin stock list). */
  initialFromId?: string
}

/** The move form is valid with two different bins and a positive quantity. */
export function isMoveFormValid(fromId: string, toId: string, quantity: number): boolean {
  return Boolean(fromId) && Boolean(toId) && fromId !== toId && Number.isFinite(quantity) && quantity > 0
}

/** Free quantity of a bin: on hand minus reserved, never negative. */
export function freeQuantity(row: Pick<InventoryStockByLocation, 'quantity_on_hand' | 'quantity_reserved'>): number {
  return Math.max(0, row.quantity_on_hand - row.quantity_reserved)
}

function BinSelect({
  id,
  label,
  placeholder,
  value,
  onChange,
  bins,
  disabled,
}: {
  id: string
  label: string
  placeholder: string
  value: string
  onChange: (value: string) => void
  bins: Array<{ id: string; name: string }>
  disabled?: boolean
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="min-h-11 sm:min-h-9">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {bins.map((bin) => (
            <SelectItem key={bin.id} value={bin.id} className="min-h-11 sm:min-h-8">
              {bin.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function useMoveSources(itemId: string, open: boolean, initialFromId: string) {
  const { t } = useTranslation('inventory')
  const { data: stockRows } = useInventoryStockByLocation(open ? itemId : '')
  const sources = React.useMemo(() => (stockRows ?? []).filter((row) => row.quantity_on_hand > 0), [stockRows])
  const [pickedFromId, setFromId] = React.useState(initialFromId)
  const fromId = pickedFromId || (sources.length === 1 ? sources[0].location_id : '')
  const fromRow = sources.find((row) => row.location_id === fromId)
  const fromBins = sources.map((row) => ({
    id: row.location_id,
    name: t(row.quantity_reserved > 0 ? 'moveStock.fromOptionReserved' : 'moveStock.fromOption', {
      name: row.location_name,
      free: formatNumber(freeQuantity(row)),
      reserved: formatNumber(row.quantity_reserved),
    }),
  }))
  return { stockRows, sources, fromBins, fromId, setFromId, freeAtSource: fromRow ? freeQuantity(fromRow) : null }
}

function MoveQuantityField({
  value,
  onChange,
  freeAtSource,
  exceedsFree,
  label,
}: {
  value: string
  onChange: (value: string) => void
  freeAtSource: number | null
  exceedsFree: boolean
  label: string
}) {
  const { t } = useTranslation('inventory')
  return (
    <div className="grid gap-2">
      <Label htmlFor="move-quantity">{label}</Label>
      <Input
        id="move-quantity"
        inputMode="decimal"
        className="min-h-11 sm:min-h-9"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={exceedsFree ? true : undefined}
        aria-describedby={freeAtSource !== null ? 'move-quantity-hint' : undefined}
      />
      {freeAtSource !== null ? (
        <div className="flex min-h-11 items-center justify-between gap-2 sm:min-h-0">
          <p
            id="move-quantity-hint"
            role={exceedsFree ? 'alert' : undefined}
            className={exceedsFree ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
          >
            {t(exceedsFree ? 'moveStock.exceedsFree' : 'moveStock.freeHint', { free: formatNumber(freeAtSource) })}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-8"
            disabled={freeAtSource <= 0}
            onClick={() => onChange(String(freeAtSource))}
          >
            {t('moveStock.all')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/** "Umlagern": moves free stock of one article between two bins of the active site (permission `stock.move`). */
export function MoveInventoryStockDialog({ item, open, onOpenChange, onDone, initialFromId = '' }: MoveInventoryStockDialogProps) {
  const { t } = useTranslation('inventory')
  const moveMutation = useMoveInventoryStock(item.id)
  const { data: locations } = useLocations({ enabled: open })
  const bins = React.useMemo(
    () => (locations ?? []).filter((location) => location.type === 'bin'),
    [locations],
  )
  const { stockRows, sources, fromBins, fromId, setFromId, freeAtSource } = useMoveSources(item.id, open, initialFromId)
  const [toId, setToId] = React.useState('')
  const [quantity, setQuantity] = React.useState('')
  const [setAsDefault, setSetAsDefault] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const amountText = Number(quantity.replace(',', '.'))
  const exceedsFree = freeAtSource !== null && Number.isFinite(amountText) && amountText > freeAtSource
  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const amount = Number(quantity.replace(',', '.'))
    if (!isMoveFormValid(fromId, toId, amount)) {
      setError(t('moveStock.validation'))
      return
    }
    if (exceedsFree) return
    setError(null)
    try {
      await moveMutation.mutateAsync({ fromLocationId: fromId, toLocationId: toId, quantity: amount, setAsDefault })
      toast.success(t('moveStock.success'))
      onDone()
      onOpenChange(false)
    } catch (failure: unknown) {
      setError(getErrorMessage(failure, t('moveStock.failed')))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[425px]">
        <form onSubmit={handleSubmit} noValidate>
          <DialogHeader>
            <DialogTitle>{t('moveStock.title')}</DialogTitle>
            <p className="break-words text-sm text-muted-foreground">
              {item.sku} · {item.name}
            </p>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <BinSelect
              id="move-from"
              label={t('moveStock.from')}
              placeholder={t('moveStock.selectBin')}
              value={fromId}
              onChange={setFromId}
              bins={fromBins}
            />
            {stockRows && sources.length === 0 ? (
              <p role="status" className="text-sm text-muted-foreground">
                {t('moveStock.noSource')}
              </p>
            ) : null}
            <BinSelect
              id="move-to"
              label={t('moveStock.to')}
              placeholder={t('moveStock.selectBin')}
              value={toId}
              onChange={setToId}
              bins={bins.filter((bin) => bin.id !== fromId)}
            />
            <MoveQuantityField
              value={quantity}
              onChange={setQuantity}
              freeAtSource={freeAtSource}
              exceedsFree={exceedsFree}
              label={t('moveStock.quantity')}
            />
            <label htmlFor="move-default" className="flex min-h-11 items-center gap-3 text-sm">
              <Checkbox
                id="move-default"
                checked={setAsDefault}
                onCheckedChange={(checked) => setSetAsDefault(checked === true)}
              />
              {t('moveStock.setDefault')}
            </label>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <SubmitButtonPending
              type="submit"
              pending={moveMutation.isPending}
              disabled={exceedsFree}
              label={t('moveStock.submit')}
              className="min-h-11 sm:min-h-9"
            />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
