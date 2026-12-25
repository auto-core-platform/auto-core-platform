import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useSaveStandardFee, type StandardFee, type StandardFeeChargeBasis } from '@/api/standard-fees'
import { useRevenueGroups, useRevenueGroupTaxRates } from '@/api/useFinance'
import type { AdminSiteRecord, LegalEntityRecord } from '@/api/site-admin'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { StandardFeeTriggerPicker } from './StandardFeeTriggerPicker'
import {
  standardFeeFormIssue,
  toStandardFeeForm,
  toStandardFeePayload,
  type StandardFeeForm,
  type StandardFeeSiteForm,
} from './standard-fee-form'

const BASES: readonly StandardFeeChargeBasis[] = ['PER_ORDER', 'PER_PIECE', 'PER_UNIT']
const NO_GROUP = 'none'
const EXAMPLES = ['oil', 'tyres', 'battery', 'brakeFluid'] as const
const REASON_ID = 'standard-fee-save-reason'

function StandardFeeFields({
  entity,
  sites,
  fee,
  onDone,
}: {
  entity: LegalEntityRecord
  sites: AdminSiteRecord[]
  fee: StandardFee | null
  onDone: () => void
}) {
  const { t, i18n } = useTranslation('settings')
  const language = i18n.language
  const save = useSaveStandardFee()
  const taxRates = useRevenueGroupTaxRates().data ?? [entity.country_iso === 'DE' ? 19 : 20]
  const groups = useRevenueGroups().data ?? []
  const [form, setForm] = React.useState<StandardFeeForm>(() =>
    toStandardFeeForm(
      fee,
      sites.map((site) => site.id),
      entity.country_iso === 'DE' ? 19 : 20,
      language,
    ),
  )
  const issue = standardFeeFormIssue(form, language)
  const reason = issue ? t(`legalEntities.standardFees.issues.${issue}`) : null
  const update = <K extends keyof StandardFeeForm>(key: K, value: StandardFeeForm[K]) =>
    setForm((previous) => ({ ...previous, [key]: value }))
  const updateSite = (siteId: string, change: Partial<StandardFeeSiteForm>) =>
    update(
      'sites',
      form.sites.map((site) => (site.siteId === siteId ? { ...site, ...change } : site)),
    )

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (issue) return
    try {
      await save.mutateAsync(toStandardFeePayload(form, entity.id, language, fee?.id))
      toast.success(t('legalEntities.standardFees.saved'))
      onDone()
    } catch (error) {
      toast.error(getErrorMessage(error, t('legalEntities.standardFees.saveFailed')))
    }
  }

  return (
    <form className="space-y-4" onSubmit={(event) => void submit(event)}>
      <div className="space-y-2">
        <Label htmlFor="standard-fee-name" className={REQUIRED_LABEL_CLASS}>
          {t('legalEntities.standardFees.name')}
        </Label>
        <Input
          id="standard-fee-name"
          className="min-h-11"
          aria-required="true"
          maxLength={120}
          value={form.name}
          onChange={(event) => update('name', event.target.value)}
        />
        {fee ? null : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">{t('legalEntities.standardFees.examplesLabel')}</span>
            {EXAMPLES.map((example) => (
              <Button
                key={example}
                type="button"
                variant="outline"
                className="min-h-11"
                data-action-exempt="ui-state"
                onClick={() => update('name', t(`legalEntities.standardFees.examples.${example}`))}
              >
                {t(`legalEntities.standardFees.examples.${example}`)}
              </Button>
            ))}
          </div>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="standard-fee-price" className={REQUIRED_LABEL_CLASS}>
            {t('legalEntities.standardFees.netPrice')}
          </Label>
          <Input
            id="standard-fee-price"
            className="min-h-11"
            inputMode="decimal"
            aria-required="true"
            value={form.netPrice}
            onChange={(event) => update('netPrice', event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="standard-fee-vat">{t('legalEntities.standardFees.vat')}</Label>
          <Select value={form.taxRate} onValueChange={(value) => update('taxRate', value)}>
            <SelectTrigger id="standard-fee-vat" className="min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[...new Set([...taxRates.map(String), form.taxRate])].map((rate) => (
                <SelectItem key={rate} value={rate}>
                  {rate} %
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="standard-fee-group">{t('legalEntities.standardFees.revenueGroup')}</Label>
          <Select
            value={form.revenueGroupId || NO_GROUP}
            onValueChange={(value) => update('revenueGroupId', value === NO_GROUP ? '' : value)}
          >
            <SelectTrigger id="standard-fee-group" className="min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_GROUP}>{t('legalEntities.standardFees.defaultGroup')}</SelectItem>
              {groups.map((group) => (
                <SelectItem key={group.id} value={String(group.id)}>
                  {group.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="standard-fee-basis">{t('legalEntities.standardFees.basis')}</Label>
          <Select value={form.chargeBasis} onValueChange={(value) => update('chargeBasis', value as StandardFeeChargeBasis)}>
            <SelectTrigger id="standard-fee-basis" className="min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BASES.map((basis) => (
                <SelectItem key={basis} value={basis}>
                  {t(`legalEntities.standardFees.bases.${basis}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <StandardFeeTriggerPicker value={form.triggers} onChange={(next) => update('triggers', next)} />

      {sites.length > 0 ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('legalEntities.standardFees.sites')}</legend>
          {sites.map((site) => {
            const own = form.sites.find((entry) => entry.siteId === site.id)
            if (!own) return null
            return (
              <div key={site.id} className="grid items-center gap-2 sm:grid-cols-[1fr_8rem_auto]">
                <span className="text-sm">{site.name}</span>
                <Input
                  className="min-h-11"
                  inputMode="decimal"
                  aria-label={t('legalEntities.standardFees.sitePrice', { site: site.name })}
                  placeholder={form.netPrice}
                  value={own.price}
                  disabled={own.disabled}
                  onChange={(event) => updateSite(site.id, { price: event.target.value })}
                />
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <Checkbox
                    checked={own.disabled}
                    onCheckedChange={(checked) => updateSite(site.id, { disabled: checked === true })}
                  />
                  {t('legalEntities.standardFees.siteOff')}
                </label>
              </div>
            )
          })}
        </fieldset>
      ) : null}

      <label className="flex min-h-11 items-center gap-3 text-sm">
        <Checkbox checked={form.isActive} onCheckedChange={(checked) => update('isActive', checked === true)} />
        {t('legalEntities.standardFees.active')}
      </label>

      <div className="space-y-1">
        <Button
          type="submit"
          className="min-h-11"
          disabled={Boolean(issue) || save.isPending}
          aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
        >
          {t('legalEntities.standardFees.save')}
        </Button>
        <DisabledReason id={REASON_ID} reason={reason} />
      </div>
    </form>
  )
}

/** Create or change one standard fee; `trigger` opens it. */
export function StandardFeeDialog({
  entity,
  sites,
  fee,
  trigger,
}: {
  entity: LegalEntityRecord
  sites: AdminSiteRecord[]
  fee: StandardFee | null
  trigger: React.ReactNode
}) {
  const { t } = useTranslation('settings')
  const [open, setOpen] = React.useState(false)
  const title = t(fee ? 'legalEntities.standardFees.editTitle' : 'legalEntities.standardFees.newTitle')
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">{title}</DialogDescription>
        </DialogHeader>
        <StandardFeeFields entity={entity} sites={sites} fee={fee} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}
