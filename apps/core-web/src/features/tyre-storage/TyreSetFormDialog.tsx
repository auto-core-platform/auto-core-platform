import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { components } from '@/api/generated/openapi'
import { useTyreStorageSettings, useUpdateTyreSet, type TyreSet } from '@/api/tyre-storage'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { guardDateSave } from '@/components/ui/date-guard'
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
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { RimTypeChoice } from './RimTypeChoice'
import { suggestPlannedSwapOn } from './tyre-einlagern-model'
import { TyreSetOwnerField } from './TyreSetOwnerField'
import type { Customer } from '@/api/types'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  existing: TyreSet | null
}

function ownerChange(newOwner: Customer | null, existing: TyreSet) {
  return newOwner && newOwner.id !== existing.customerId ? { customerId: newOwner.id } : {}
}

/** Edits owner, label, season, rim type, planned swap date, bin and dimension of a stored set. Creating and storing a set is the Einlagern flow. */
export function TyreSetFormDialog({ open, onOpenChange, existing }: Props) {
  const { t } = useTranslation(['inventory', 'common'])
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const updateTyreSet = useUpdateTyreSet()
  // Customer and vehicle pages mount the closed dialog; only the open one needs the settings.
  const settings = useTyreStorageSettings({ enabled: open }).data
  const [label, setLabel] = useState('')
  const [season, setSeason] = useState<components['schemas']['TyreSeason']>('WINTER')
  const [binLabel, setBinLabel] = useState('')
  const [rimType, setRimType] = useState<components['schemas']['TyreRimType'] | ''>('')
  const [dimension, setDimension] = useState('')
  const [plannedSwapOn, setPlannedSwapOn] = useState('')
  const [plannedSwapEdited, setPlannedSwapEdited] = useState(false)
  const [newOwner, setNewOwner] = useState<Customer | null>(null)

  useEffect(() => {
    if (!open) return
    setLabel(existing?.label ?? '')
    setSeason(existing?.season ?? 'WINTER')
    setBinLabel(existing?.binLabel ?? '')
    setRimType(existing?.rimType ?? '')
    setDimension(existing?.dimension ?? '')
    setPlannedSwapOn(existing?.plannedSwapOn ?? '')
    setPlannedSwapEdited(false)
    setNewOwner(null)
  }, [open, existing])

  const handleSeasonChange = (nextSeason: components['schemas']['TyreSeason']) => {
    setSeason(nextSeason)
    if (plannedSwapEdited) return
    // Back on the stored season: keep the stored date (it may have been chosen by hand).
    if (nextSeason === existing?.season) {
      setPlannedSwapOn(existing.plannedSwapOn ?? '')
      return
    }
    if (nextSeason === 'ALL_SEASON') {
      setPlannedSwapOn('')
      return
    }
    if (settings) {
      setPlannedSwapOn(suggestPlannedSwapOn(nextSeason, settings))
    }
  }

  const submit = async () => {
    try {
      if (!existing) return
      const body: Record<string, unknown> = { label, season, ...ownerChange(newOwner, existing) }
      // Unchanged is not sent, so an unknown rim type stays unknown.
      if (rimType !== (existing.rimType ?? '')) {
        body.rimType = rimType
      }
      if (binLabel !== (existing.binLabel ?? '')) {
        body.binLabel = binLabel || null
      }
      if (dimension !== (existing.dimension ?? '')) {
        body.dimension = dimension || null
      }
      // With a season change the backend derives a date unless one is sent, so also send a hand-edited stored value.
      const keepsEditedDate = plannedSwapEdited && season !== existing.season
      if (keepsEditedDate || plannedSwapOn !== (existing.plannedSwapOn ?? '')) {
        body.plannedSwapOn = plannedSwapOn || null
      }
      await updateTyreSet.mutateAsync({
        id: existing.id,
        body: body as components['schemas']['UpdateTyreSetDto'],
      })
      toast.success(t('inventory:tyreStorage.form.success'))
      onOpenChange(false)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('inventory:tyreStorage.form.failed')))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t('inventory:tyreStorage.form.editTitle')}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {existing?.customerId ? <TyreSetOwnerField currentName={existing.customerName} value={newOwner} onChange={setNewOwner} /> : null}
          <div className="space-y-2">
            <Label htmlFor="tyre-set-form-label">{t('inventory:tyreStorage.form.label')}</Label>
            <Input id="tyre-set-form-label" className="min-h-11" value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="tyre-set-form-season">{t('inventory:tyreStorage.form.season')}</Label>
            <Select value={season} onValueChange={(v) => handleSeasonChange(v as typeof season)}>
              <SelectTrigger id="tyre-set-form-season" className="min-h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="WINTER">{t('inventory:tyreStorage.list.filters.winter')}</SelectItem>
                <SelectItem value="SUMMER">{t('inventory:tyreStorage.list.filters.summer')}</SelectItem>
                <SelectItem value="ALL_SEASON">{t('inventory:tyreStorage.list.filters.allSeason')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <RimTypeChoice id="tyre-set-form-rim" value={rimType} onChange={setRimType} />
          <div className="space-y-2">
            <Label htmlFor="tyre-set-form-planned-swap">{t('inventory:tyreStorage.form.plannedSwapOn')}</Label>
            <DateField
              id="tyre-set-form-planned-swap"
              className="min-h-11"
              value={plannedSwapOn}
              onChange={(next) => {
                setPlannedSwapOn(next)
                setPlannedSwapEdited(true)
              }}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="tyre-set-form-bin">{t('inventory:tyreStorage.form.binLabel')}</Label>
            <Input id="tyre-set-form-bin" className="min-h-11" value={binLabel} onChange={(e) => setBinLabel(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="tyre-set-form-dimension">{t('inventory:tyreStorage.form.dimension')}</Label>
            <Input
              id="tyre-set-form-dimension"
              className="min-h-11"
              placeholder={t('inventory:tyreStorage.form.dimensionPlaceholder')}
              value={dimension}
              onChange={(e) => setDimension(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button className="min-h-11" onClick={guardDateSave(submit)} disabled={!label.trim()}>
            {t('common:actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
