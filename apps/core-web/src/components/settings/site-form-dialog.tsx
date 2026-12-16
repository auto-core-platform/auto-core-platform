import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { LegalEntityRecord } from '@/api/site-admin'
import { HOLIDAY_SUBDIVISIONS, type HolidayCountry } from '@/components/settings/site-holiday-regions'
import { SITE_TIMEZONES, isSiteFormValid, type SiteFormState } from '@/components/settings/site-form'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
  const set = <K extends keyof SiteFormState>(key: K, value: SiteFormState[K]) => onChange({ ...form, [key]: value })
  const regions = HOLIDAY_SUBDIVISIONS[form.holidayCountryIso]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            onSubmit()
          }}
        >
          <DialogHeader>
            <DialogTitle>{isEdit ? t('sites.dialog.editTitle') : t('sites.dialog.createTitle')}</DialogTitle>
            <DialogDescription className="sr-only">{t('sites.dialog.srSummary')}</DialogDescription>
          </DialogHeader>

          <div className="grid gap-2">
            <Label htmlFor="site-legal-entity">{t('sites.dialog.legalEntity')}</Label>
            <Select
              value={form.legalEntityId}
              onValueChange={(value) => set('legalEntityId', value)}
              disabled={isEdit}
            >
              <SelectTrigger id="site-legal-entity">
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
          </div>

          <div className="grid gap-2">
            <Label htmlFor="site-code">{t('sites.dialog.code')}</Label>
            <Input
              id="site-code"
              value={form.code}
              maxLength={32}
              disabled={isEdit}
              aria-invalid={codeError ? true : undefined}
              aria-describedby={codeError ? 'site-code-error' : undefined}
              onChange={(event) => set('code', event.target.value)}
            />
            {codeError ? (
              <p id="site-code-error" role="alert" className="text-sm text-destructive">
                {codeError}
              </p>
            ) : null}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="site-name">{t('sites.dialog.name')}</Label>
            <Input id="site-name" value={form.name} maxLength={120} onChange={(event) => set('name', event.target.value)} />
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
            <Button type="submit" disabled={isPending || !isSiteFormValid(form, isEdit)}>
              {isEdit ? t('sites.dialog.save') : t('sites.dialog.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
