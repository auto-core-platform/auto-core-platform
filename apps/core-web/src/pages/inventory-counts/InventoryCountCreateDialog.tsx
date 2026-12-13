import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { toast } from 'sonner'
import { useInventory } from '@/api/inventory'
import { useLocations } from '@/api/locations'
import { useCreateInventoryCount, type CreateInventoryCountPayload, type InventoryCountScope } from '@/api/inventory-counts'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorBody, getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { formatLocalDateInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { boundsFromErrorBody, isEffectiveDateOutOfRange, type EffectiveDateBounds } from './inventory-count-effective-date'
import { InventoryCountEffectiveDateField, useEffectiveDateRange } from './InventoryCountEffectiveDateField'

const SCOPES: readonly InventoryCountScope[] = ['SITE', 'WAREHOUSE', 'LOCATION_SUBTREE', 'ITEM_LIST']

type PickedItem = { id: string; sku: string; name: string }

type Draft = {
  description: string
  scope: InventoryCountScope
  rootLocationId: string
  items: PickedItem[]
  effectiveDate: string
  blindCount: boolean
}

function initialDraft(): Draft {
  return {
    description: '',
    scope: 'SITE',
    rootLocationId: '',
    items: [],
    effectiveDate: formatLocalDateInZone(new Date(), DEFAULT_TIME_ZONE),
    blindCount: false,
  }
}

function toPayload(draft: Draft): CreateInventoryCountPayload {
  const needsRoot = draft.scope === 'WAREHOUSE' || draft.scope === 'LOCATION_SUBTREE'
  const description = draft.description.trim()
  return {
    scope: draft.scope,
    ...(description ? { description } : {}),
    effectiveDate: draft.effectiveDate,
    blindCount: draft.blindCount,
    ...(needsRoot ? { rootLocationId: draft.rootLocationId } : {}),
    ...(draft.scope === 'ITEM_LIST' ? { itemIds: draft.items.map((item) => item.id) } : {}),
  }
}

/** Reason the draft cannot be created yet, as a `create.*` message key; null when it can. */
function draftBlockerKey(draft: Draft, bounds: EffectiveDateBounds): 'pickLocation' | 'pickItems' | 'pickDate' | 'dateOutOfRange' | null {
  if ((draft.scope === 'WAREHOUSE' || draft.scope === 'LOCATION_SUBTREE') && !draft.rootLocationId) {
    return 'pickLocation'
  }
  if (draft.scope === 'ITEM_LIST' && draft.items.length === 0) return 'pickItems'
  if (!draft.effectiveDate) return 'pickDate'
  return isEffectiveDateOutOfRange(draft.effectiveDate, bounds) ? 'dateOutOfRange' : null
}

function ItemPicker({ items, onChange }: { items: PickedItem[]; onChange: (items: PickedItem[]) => void }) {
  const { t } = useTranslation('inventory')
  const [query, setQuery] = useState('')
  const { data, isFetching } = useInventory({ search: query, pageSize: 8 }, { enabled: query.trim().length > 0 })
  const results = (data?.data ?? []).filter((item) => !items.some((picked) => picked.id === item.id))

  return (
    <div className="space-y-2">
      <Label htmlFor="inventory-count-item-search">{t('inventoryCounts.create.items')}</Label>
      <Input
        id="inventory-count-item-search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t('inventoryCounts.create.itemSearchPlaceholder')}
      />
      {query.trim().length > 0 ? (
        <div className="max-h-40 overflow-y-auto rounded-md border border-border">
          {isFetching ? <p className="px-3 py-2 text-sm text-muted-foreground">{t('shared.searching')}</p> : null}
          {results.map((item) => (
            <button
              key={item.id}
              type="button"
              className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50"
              onClick={() => {
                onChange([...items, { id: item.id, sku: item.sku, name: item.name }])
                setQuery('')
              }}
            >
              <span className="font-medium">{item.sku}</span>
              <span className="truncate text-muted-foreground">{item.name}</span>
            </button>
          ))}
        </div>
      ) : null}
      <ul className="flex flex-wrap gap-2">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-1 rounded-md border border-input px-3 text-sm hover:bg-muted/50"
              aria-label={t('inventoryCounts.create.removeItem', { sku: item.sku })}
              onClick={() => onChange(items.filter((picked) => picked.id !== item.id))}
            >
              {item.sku}
              <X className="size-3" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

type DialogProps = { open: boolean; onOpenChange: (open: boolean) => void }

export function InventoryCountCreateDialog({ open, onOpenChange }: DialogProps) {
  const { t } = useTranslation(['inventory', 'common'])
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  const navigate = useNavigate()
  const create = useCreateInventoryCount()
  const [draft, setDraft] = useState<Draft>(initialDraft)
  const { today, bounds, outOfRange: dateOutOfRange, setServerBounds } = useEffectiveDateRange(draft.effectiveDate)
  const patch = (next: Partial<Draft>) => setDraft((current) => ({ ...current, ...next }))
  const needsRoot = draft.scope === 'WAREHOUSE' || draft.scope === 'LOCATION_SUBTREE'
  const { data: locations = [] } = useLocations({ enabled: open && needsRoot })
  const rootOptions = locations.filter((location) => draft.scope !== 'WAREHOUSE' || location.type === 'warehouse')

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setDraft(initialDraft())
      setServerBounds(null)
    }
    onOpenChange(next)
  }

  const submit = () => {
    const blocker = draftBlockerKey(draft, bounds)
    if (blocker === 'dateOutOfRange') return
    if (blocker) {
      toast.error(t(`inventory:inventoryCounts.create.${blocker}`))
      return
    }
    create.mutate(toPayload(draft), {
      onSuccess: (count) => {
        handleOpenChange(false)
        navigate(`/inventory-counts/${count.id}`)
      },
      onError: (error) => {
        const range = getErrorCode(error) === 'INVENTORY_COUNT_EFFECTIVE_DATE_OUT_OF_RANGE' ? boundsFromErrorBody(getErrorBody(error)) : null
        if (range) setServerBounds(range)
        else toast.error(getErrorMessage(error, t('inventory:inventoryCounts.errors.createFailed')))
      },
    })
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent fullScreenOnPhone className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('inventory:inventoryCounts.create.title')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="inventory-count-description">{t('inventory:inventoryCounts.create.designation')}</Label>
            <Input
              id="inventory-count-description"
              value={draft.description}
              maxLength={500}
              onChange={(event) => patch({ description: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="inventory-count-scope">{t('inventory:inventoryCounts.create.scope')}</Label>
            <Select value={draft.scope} onValueChange={(scope) => patch({ scope: scope as InventoryCountScope, rootLocationId: '', items: [] })}>
              <SelectTrigger id="inventory-count-scope">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SCOPES.map((scope) => (
                  <SelectItem key={scope} value={scope}>
                    {t(`inventory:inventoryCounts.scope.${scope}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {needsRoot ? (
            <div className="space-y-2">
              <Label htmlFor="inventory-count-root">{t(draft.scope === 'WAREHOUSE' ? 'inventory:inventoryCounts.create.warehouse' : 'inventory:inventoryCounts.create.location')}</Label>
              <Select value={draft.rootLocationId} onValueChange={(rootLocationId) => patch({ rootLocationId })}>
                <SelectTrigger id="inventory-count-root">
                  <SelectValue placeholder={t(draft.scope === 'WAREHOUSE' ? 'inventory:inventoryCounts.create.pickWarehouse' : 'inventory:inventoryCounts.create.pickLocation')} />
                </SelectTrigger>
                <SelectContent>
                  {rootOptions.map((location) => (
                    <SelectItem key={location.id} value={location.id}>
                      {t('inventory:shared.locationCodeName', { code: location.code, name: location.name })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {draft.scope === 'ITEM_LIST' ? <ItemPicker items={draft.items} onChange={(items) => patch({ items })} /> : null}
          <InventoryCountEffectiveDateField
            value={draft.effectiveDate}
            onChange={(effectiveDate) => patch({ effectiveDate })}
            today={today}
            bounds={bounds}
            outOfRange={dateOutOfRange}
          />
          <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
            <Checkbox
              id="inventory-count-blind"
              data-testid="inventory-count-blind"
              className="h-5 w-5"
              checked={draft.blindCount}
              onCheckedChange={(checked) => patch({ blindCount: checked === true })}
            />
            {t('inventory:inventoryCounts.create.blindCount')}
          </label>
        </div>
        <DialogFooter className="max-sm:gap-2">
          <Button variant="outline" className="max-sm:min-h-11" onClick={() => handleOpenChange(false)}>
            {t('common:actions.cancel')}
          </Button>
          <Button className="max-sm:min-h-11" disabled={create.isPending} onClick={submit}>
            {t('inventory:inventoryCounts.create.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
