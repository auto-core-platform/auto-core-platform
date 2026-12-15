import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useCreateLocation, useLocations, type StorageLocation } from '@/api/locations'
import { buttonVariants } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { cn } from '@/lib/utils'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'

const TYRE_HOTEL_NAME = /tire|tyre|reifen/i

/** Warehouse a new rack goes under: the tyre hotel when one is recognisable, else the first active warehouse. */
export function pickTyreHotel(warehouses: StorageLocation[]): StorageLocation | undefined {
  return warehouses.find((w) => TYRE_HOTEL_NAME.test(`${w.name} ${w.code}`)) ?? warehouses[0]
}

type Props = { fallback: ReactNode; onCreated: (locationId: string) => void }

/** Creates a `customer_storage` rack inside the Einlagern dialog, so the draft stays and the new rack gets selected. */
export function InlineRackCreate({ fallback, onCreated }: Props) {
  const canManage = can(useAccess(), 'stock.location.manage')
  const warehouses = (useLocations().data ?? []).filter((l) => l.type === 'warehouse' && l.is_active !== false)
  if (!canManage) return null
  if (warehouses.length === 0) return <>{fallback}</>
  return <RackCreateForm warehouses={warehouses} onCreated={onCreated} />
}

function RackCreateForm({ warehouses, onCreated }: { warehouses: StorageLocation[]; onCreated: (locationId: string) => void }) {
  const { t } = useTranslation('inventory')
  const create = useCreateLocation()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [parentId, setParentId] = useState(() => pickTyreHotel(warehouses)?.id ?? '')
  const ready = name.trim() !== '' && code.trim() !== '' && parentId !== ''
  const reason = ready ? null : t('tyreStorage.actionDialog.rackNeedsFields')

  const submit = () => {
    if (!ready || create.isPending) return
    create.mutate(
      { name: name.trim(), code: code.trim(), type: 'customer_storage', parentId },
      { onSuccess: (rack: { id: string }) => onCreated(rack.id) },
    )
  }
  const onEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    submit()
  }

  if (!open) {
    return (
      <button type="button" className={cn(buttonVariants({ variant: 'outline' }), 'min-h-11')} data-testid="rack-create-open" onClick={() => setOpen(true)}>
        {t('tyreStorage.actionDialog.rackCreateOpen')}
      </button>
    )
  }
  return (
    <div className="space-y-3 rounded-md border p-3" data-testid="rack-create-form">
      <div className="space-y-2">
        <Label htmlFor="rack-create-name" className={REQUIRED_LABEL_CLASS}>{t('tyreStorage.actionDialog.rackName')}</Label>
        <Input id="rack-create-name" className="min-h-11" value={name} aria-required="true" disabled={create.isPending}
          onChange={(event) => setName(event.target.value)} onKeyDown={onEnter} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="rack-create-code" className={REQUIRED_LABEL_CLASS}>{t('tyreStorage.actionDialog.rackCode')}</Label>
        <Input id="rack-create-code" className="min-h-11" value={code} aria-required="true" disabled={create.isPending}
          onChange={(event) => setCode(event.target.value)} onKeyDown={onEnter} />
      </div>
      {warehouses.length > 1 && (
        <div className="space-y-2">
          <Label htmlFor="rack-create-parent" className={REQUIRED_LABEL_CLASS}>{t('tyreStorage.actionDialog.rackWarehouse')}</Label>
          <select id="rack-create-parent" className={cn(mobileNativeSelectClass, 'min-h-11 h-auto')} value={parentId}
            onChange={(event) => setParentId(event.target.value)} disabled={create.isPending}>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </div>
      )}
      {create.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(create.error, t('tyreStorage.actionDialog.rackCreateFailed'))}</p>}
      <button type="button" className={cn(buttonVariants(), 'min-h-11 w-full sm:w-auto')} disabled={!ready || create.isPending}
        aria-describedby={disabledReasonDescribedBy('rack-create-reason', reason)} onClick={submit}>
        {create.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        {t('tyreStorage.actionDialog.rackCreateSubmit')}
      </button>
      <DisabledReason id="rack-create-reason" reason={reason} />
    </div>
  )
}
