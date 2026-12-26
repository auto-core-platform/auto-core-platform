import * as React from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { LegalEntityRecord } from '@/api/site-admin'
import { HOLIDAY_SUBDIVISIONS, type HolidayCountry } from '@/components/settings/site-holiday-regions'
import { SITE_TIMEZONES, missingSiteFields, type SiteFormState, type SiteRequiredField } from '@/components/settings/site-form'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

type SiteFormDialogProps = {
  open: boolean
  mode: 'create' | 'edit'
  form: SiteFormState
  legalEntities: LegalEntityRecord[]
  codeError: string | null
  isPending: boolean
  onChange: (next: SiteFormState) => void
  onOpenChange: (open: boolean) => void
  onSubmit: () => void
}

export function SiteFormDialog({
  open,
  mode,
  form,
  legalEntities,
  codeError,
  isPending,
  onChange,
  onOpenChange,
  onSubmit,
}: SiteFormDialogProps) {
  const { t } = useTranslation('settings')
  const isEdit = mode === 'edit'
  const [missing, setMissing] = React.useState<SiteRequiredField[]>([])
  React.useEffect(() => {
    if (open) setMissing([])
  }, [open])
  const set = <K extends keyof SiteFormState>(key: K, value: SiteFormState[K]) => {
    setMissing((previous) => previous.filter((field) => field !== key))
    onChange({ ...form, [key]: value })
  }
  const requiredMessage = (field: SiteRequiredField) => (missing.includes(field) ? t('formErrors.required') : null)
  const regions = HOLIDAY_SUBDIVISIONS[form.holidayCountryIso]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form
          className="grid gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            if (isPending) return
            const stillMissing = missingSiteFields(form, isEdit)
            setMissing(stillMissing)
            if (stillMissing.length === 0) onSubmit()
          }}
        >
          <DialogHeader>
            <DialogTitle>{isEdit ? t('sites.dialog.editTitle') : t('sites.dialog.createTitle')}</DialogTitle>
          </DialogHeader>

          <div className="grid gap-2">
            <Label htmlFor="site-legal-entity" className={REQUIRED_LABEL_CLASS}>{t('sites.dialog.legalEntity')}</Label>
            <Select
              value={form.legalEntityId}
              onValueChange={(value) => set('legalEntityId', value)}
              disabled={isEdit}
            >
              <SelectTrigger id="site-legal-entity" aria-required {...fieldInvalidProps('site-legal-entity-error', requiredMessage('legalEntityId'))}>
                <SelectValue placeholder={t('sites.dialog.legalEntityPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {legalEntities.map((entity) => (
                  <SelectItem key={entity.id} value={entity.id}>
                    {entity.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError id="site-legal-entity-error" message={requiredMessage('legalEntityId')} />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="site-code" className={REQUIRED_LABEL_CLASS}>{t('sites.dialog.code')}</Label>
            <Input
              id="site-code"
              value={form.code}
              maxLength={32}
              disabled={isEdit}
              aria-required
              {...fieldInvalidProps('site-code-error', codeError ?? requiredMessage('code'))}
              onChange={(event) => set('code', event.target.value)}
            />
            <FieldError id="site-code-error" message={codeError ?? requiredMessage('code')} />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="site-name" className={REQUIRED_LABEL_CLASS}>{t('sites.dialog.name')}</Label>
            <Input
              id="site-name"
              value={form.name}
              maxLength={120}
              aria-required
              {...fieldInvalidProps('site-name-error', requiredMessage('name'))}
              onChange={(event) => set('name', event.target.value)}
            />
            <FieldError id="site-name-error" message={requiredMessage('name')} />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="site-street">{t('sites.dialog.street')}</Label>
            <Input id="site-street" maxLength={200} value={form.addressStreet} onChange={(event) => set('addressStreet', event.target.value)} />
          </div>

          <div className="grid grid-cols-[110px_1fr] gap-3">
            <div className="grid gap-2">
              <Label htmlFor="site-zip">{t('sites.dialog.zip')}</Label>
              <Input id="site-zip" maxLength={20} value={form.addressZip} onChange={(event) => set('addressZip', event.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="site-city">{t('sites.dialog.city')}</Label>
              <Input id="site-city" maxLength={120} value={form.addressCity} onChange={(event) => set('addressCity', event.target.value)} />
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="site-region">{t('sites.dialog.region')}</Label>
            <Select
              value={form.holidaySubdivisionCode || 'none'}
              onValueChange={(value) => set('holidaySubdivisionCode', value === 'none' ? '' : value)}
            >
              <SelectTrigger id="site-region">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{t('sites.dialog.regionNone')}</SelectItem>
                {regions.map((region) => (
                  <SelectItem key={region.code} value={region.code}>
                    {region.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {isEdit ? (
            <div className="grid gap-2">
              <Label htmlFor="site-pickup-days">{t('sites.dialog.pickupReminderDays')}</Label>
              <Input
                id="site-pickup-days"
                type="number"
                inputMode="numeric"
                min={1}
                max={365}
                value={form.partsPickupReminderDays}
                onChange={(event) => set('partsPickupReminderDays', event.target.value)}
              />
            </div>
          ) : null}

          <Collapsible className="grid gap-4">
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" className="justify-start px-0">
                <ChevronDown className="mr-2 h-4 w-4" aria-hidden="true" />
                {t('sites.dialog.more')}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="grid gap-4">
              <div className="grid gap-2">
                <Label htmlFor="site-timezone">{t('sites.dialog.timezone')}</Label>
                <Select value={form.timezone} onValueChange={(value) => set('timezone', value)}>
                  <SelectTrigger id="site-timezone">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SITE_TIMEZONES.map((zone) => (
                      <SelectItem key={zone} value={zone}>
                        {zone}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="site-holiday-country">{t('sites.dialog.holidayCountry')}</Label>
                <Select
                  value={form.holidayCountryIso}
                  onValueChange={(value) =>
                    onChange({ ...form, holidayCountryIso: value as HolidayCountry, holidaySubdivisionCode: '' })
                  }
                >
                  <SelectTrigger id="site-holiday-country">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="AT">{t('sites.dialog.countryAt')}</SelectItem>
                    <SelectItem value="DE">{t('sites.dialog.countryDe')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CollapsibleContent>
          </Collapsible>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('sites.dialog.cancel')}
            </Button>
            <Button type="submit" disabled={isPending}>
              {isEdit ? t('sites.dialog.save') : t('sites.dialog.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
