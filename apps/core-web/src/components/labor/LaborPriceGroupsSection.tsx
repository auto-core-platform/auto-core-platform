import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Pencil, Plus } from 'lucide-react'

import { useLaborPriceGroups, useSaveLaborPriceGroup, type LaborPriceGroup } from '@/api/labor'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { PriceGroupRateChange, PriceGroupRateHistory } from './PriceGroupRateSchedule'
import { buildPriceGroupPayload, todayIso, EMPTY_PRICE_GROUP_FORM, priceGroupToForm, type PriceGroupFormState } from './price-group-form'
import { guardDateTextSubmit } from '@/components/ui/date-guard'

export const PRICE_GROUPS_SECTION_ID = 'price-groups'

function PriceGroupDialog({ group, open, onClose }: { group: LaborPriceGroup | null; open: boolean; onClose: () => void }) {
  const { t } = useTranslation('settings')
  const save = useSaveLaborPriceGroup()
  const [form, setForm] = React.useState<PriceGroupFormState>(EMPTY_PRICE_GROUP_FORM)
  const [invalid, setInvalid] = React.useState<'code' | 'name' | 'rate' | 'duplicate' | null>(null)

  React.useEffect(() => {
    if (open) {
      setForm(group ? priceGroupToForm(group) : EMPTY_PRICE_GROUP_FORM)
      setInvalid(null)
    }
  }, [open, group])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const result = buildPriceGroupPayload(form, group)
    if (!result.ok) {
      setInvalid(result.field)
      return
    }
    try {
      await save.mutateAsync({ id: group?.id, data: result.payload })
      toast.success(t('labor.priceGroups.toast.saved'))
      onClose()
    } catch (error: unknown) {
      if (getErrorStatus(error) === 409) {
        setInvalid('duplicate')
        return
      }
      toast.error(getErrorMessage(error, t('labor.priceGroups.toast.saveFailed')))
    }
  }

  const errorText: Record<NonNullable<typeof invalid>, string> = {
    code: t('labor.priceGroups.errors.code'),
    name: t('labor.priceGroups.errors.name'),
    rate: t('labor.priceGroups.errors.rate'),
    duplicate: t('labor.priceGroups.errors.duplicate'),
  }
  const fieldError = (key: 'code' | 'name' | 'rate') =>
    invalid === key || (key === 'code' && invalid === 'duplicate') ? (
      <p role="alert" className="text-sm text-destructive">
        {errorText[invalid]}
      </p>
    ) : null

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent fullScreenOnPhone className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{group ? t('labor.priceGroups.editTitle') : t('labor.priceGroups.addTitle')}</DialogTitle>
        </DialogHeader>
        <form id="price-group-form" onSubmit={guardDateTextSubmit((event) => void submit(event))} className="space-y-4" noValidate>
          <div className="space-y-1">
            <Label htmlFor="price-group-code">{t('labor.priceGroups.code')}</Label>
            <Input
              id="price-group-code"
              value={form.code}
              maxLength={50}
              onChange={(event) => setForm({ ...form, code: event.target.value })}
            />
            {fieldError('code')}
          </div>
          <div className="space-y-1">
            <Label htmlFor="price-group-name">{t('labor.priceGroups.name')}</Label>
            <Input
              id="price-group-name"
              value={form.name}
              maxLength={200}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
            {fieldError('name')}
          </div>
          <div className="space-y-1">
            <Label htmlFor="price-group-rate">{t('labor.priceGroups.rate')}</Label>
            <Input
              id="price-group-rate"
              inputMode="decimal"
              value={form.rate}
              onChange={(event) => setForm({ ...form, rate: event.target.value })}
            />
            {fieldError('rate')}
          </div>
          {group ? (
            <>
              <PriceGroupRateChange group={group} form={form} onValidFrom={(validFrom) => setForm({ ...form, validFrom })} />
              <PriceGroupRateHistory group={group} />
            </>
          ) : null}
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox
              id="price-group-active"
              checked={form.isActive}
              onCheckedChange={(checked) => setForm({ ...form, isActive: checked === true })}
            />
            <Label htmlFor="price-group-active">{t('labor.priceGroups.active')}</Label>
          </div>
        </form>
        <DialogFooter className="max-sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('labor.priceGroups.cancel')}
          </Button>
          <Button type="submit" form="price-group-form" disabled={save.isPending}>
            {t('labor.priceGroups.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The next planned change of a group, shown under its current rate. */
function PlannedRate({ group }: { group: LaborPriceGroup }) {
  const { t } = useTranslation('settings')
  const today = todayIso()
  const next = [...group.rates].reverse().find((rate) => rate.valid_from > today)
  if (!next) return null
  return (
    <div className="text-sm text-muted-foreground" data-testid="price-group-planned-rate">
      {t('labor.priceGroups.rateChange.from', {
        date: next.valid_from.split('-').reverse().join('.'),
      })}
      : {formatCurrency(next.hourly_rate)}
    </div>
  )
}

/** Labor price groups next to the categories: list with create/edit dialog; deactivating replaces deleting. */
export function LaborPriceGroupsSection() {
  const { t } = useTranslation('settings')
  const canManage = can(useAccess(), 'labor.price_group.manage')
  const { data: groups = [], isLoading } = useLaborPriceGroups(canManage)
  const [dialog, setDialog] = React.useState<{
    group: LaborPriceGroup | null
  } | null>(null)
  const sectionRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (window.location.hash === `#${PRICE_GROUPS_SECTION_ID}`) {
      sectionRef.current?.scrollIntoView?.({ block: 'start' })
    }
  }, [])

  if (!canManage) return null

  return (
    <div id={PRICE_GROUPS_SECTION_ID} ref={sectionRef} data-testid="price-groups-section">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
          <CardTitle>{t('labor.priceGroups.title')}</CardTitle>
          <Button size="sm" onClick={() => setDialog({ group: null })}>
            <Plus className="mr-1 h-4 w-4" aria-hidden />
            {t('labor.priceGroups.add')}
          </Button>
        </CardHeader>
        <CardContent>
          {!isLoading && groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('labor.priceGroups.empty')}</p>
          ) : (
            <ul className="divide-y">
              {groups.map((group) => (
                <li key={group.id} className="flex min-h-11 items-center justify-between gap-3 py-2" data-testid="price-group-row">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">
                      {group.code} · {group.name}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {formatCurrency(group.hourly_rate)}
                      {group.is_active ? '' : ` · ${t('labor.priceGroups.inactive')}`}
                    </div>
                    <PlannedRate group={group} />
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="shrink-0"
                    aria-label={t('labor.priceGroups.editAria', {
                      code: group.code,
                    })}
                    onClick={() => setDialog({ group })}
                  >
                    <Pencil className="h-4 w-4" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <PriceGroupDialog group={dialog?.group ?? null} open={dialog !== null} onClose={() => setDialog(null)} />
    </div>
  )
}
