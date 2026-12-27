import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateLegalEntity, type LegalEntityRecord, type ShopSuppliesBase } from '@/api/site-admin'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { SettingsSubsectionHeading } from './SettingsSectionHeading'
import { ShopSuppliesRevenueGroupField } from './ShopSuppliesRevenueGroupField'
import {
  buildShopSuppliesPayload,
  toShopSuppliesForm,
  validateShopSupplies,
  type ShopSuppliesForm,
} from './shop-supplies-model'

const BASES: readonly ShopSuppliesBase[] = ['BOTH', 'LABOR', 'PARTS']

/** Shop supplies (Kleinmaterial) surcharge of one legal entity, added to invoice drafts. */
export function ShopSuppliesCard({
  entity,
  onSaved,
  active = true,
}: {
  entity: LegalEntityRecord
  onSaved: (entity: LegalEntityRecord) => void
  /** False while the card is mounted but its section is hidden. */
  active?: boolean
}) {
  const { t, i18n } = useTranslation('settings')
  const language = i18n.language
  const updateMutation = useUpdateLegalEntity()
  // Only user edits are state: untouched fields follow the stored values and the UI language.
  const [draft, setDraft] = React.useState<ShopSuppliesForm | null>(null)
  const form = draft ?? toShopSuppliesForm(entity, language)
  const touched = draft !== null

  React.useEffect(() => {
    setDraft(null)
  }, [entity])

  const errors = validateShopSupplies(form, language)
  const hasErrors = Boolean(errors.percent || errors.capNet)
  // Nothing is flagged before the first edit.
  const shown = touched ? errors : {}
  const update = <K extends keyof ShopSuppliesForm>(key: K, value: ShopSuppliesForm[K]) => {
    setDraft({ ...form, [key]: value })
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (hasErrors) return
    try {
      const updated = await updateMutation.mutateAsync(
        buildShopSuppliesPayload(entity.id, form, language, entity.shop_supplies_revenue_group),
      )
      onSaved(updated)
      setDraft(null)
      toast.success(t('legalEntities.shopSupplies.saved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('legalEntities.shopSupplies.saveFailed')))
    }
  }

  return (
    <form
      onSubmit={(event) => void save(event)}
      className="space-y-4 rounded-lg border bg-card p-4 shadow-sm sm:p-6"
      aria-labelledby="shop-supplies-heading"
    >
      <div className="flex items-center gap-2">
        <SettingsSubsectionHeading id="shop-supplies-heading" title={t('legalEntities.shopSupplies.title')} />
        <InfoHint label={t('legalEntities.shopSupplies.infoLabel')}>{t('legalEntities.shopSupplies.info')}</InfoHint>
      </div>

      <div className="flex min-h-11 items-center gap-3">
        <Checkbox
          id="shop-supplies-enabled"
          checked={form.enabled}
          onCheckedChange={(checked) => update('enabled', checked === true)}
        />
        <Label htmlFor="shop-supplies-enabled">{t('legalEntities.shopSupplies.enabled')}</Label>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="shop-supplies-percent">{t('legalEntities.shopSupplies.percent')}</Label>
          <Input
            id="shop-supplies-percent"
            inputMode="decimal"
            value={form.percent}
            aria-invalid={Boolean(shown.percent)}
            aria-describedby={shown.percent ? 'shop-supplies-percent-error' : undefined}
            onChange={(event) => update('percent', event.target.value)}
          />
          {shown.percent ? (
            <p id="shop-supplies-percent-error" className="text-sm text-destructive">
              {t(`legalEntities.shopSupplies.errors.percent.${shown.percent}`)}
            </p>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor="shop-supplies-base">{t('legalEntities.shopSupplies.base')}</Label>
          <Select value={form.base} onValueChange={(value) => update('base', value as ShopSuppliesBase)}>
            <SelectTrigger id="shop-supplies-base" className="min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BASES.map((base) => (
                <SelectItem key={base} value={base}>
                  {t(`legalEntities.shopSupplies.bases.${base}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="shop-supplies-cap">{t('legalEntities.shopSupplies.cap')}</Label>
          <Input
            id="shop-supplies-cap"
            inputMode="decimal"
            value={form.capNet}
            aria-invalid={Boolean(shown.capNet)}
            aria-describedby={shown.capNet ? 'shop-supplies-cap-error' : undefined}
            onChange={(event) => update('capNet', event.target.value)}
          />
          {shown.capNet ? (
            <p id="shop-supplies-cap-error" className="text-sm text-destructive">
              {t('legalEntities.shopSupplies.errors.capNet.range')}
            </p>
          ) : null}
        </div>
        <ShopSuppliesRevenueGroupField
          active={active}
          value={form.revenueGroup}
          onChange={(value) => update('revenueGroup', value)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" className="min-h-11" disabled={!touched || hasErrors || updateMutation.isPending}>
          {t('legalEntities.shopSupplies.save')}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {touched ? t('legalEntities.shopSupplies.state.unsaved') : t('legalEntities.shopSupplies.state.saved')}
        </p>
      </div>
    </form>
  )
}
