import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useLoanerChargeSettings, useUpdateLoanerChargeSettings, type LoanerChargeSettings } from '@/api/loaner-charges'
import { useRevenueGroups } from '@/api/useFinance'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { parseEuroToCents } from '@/lib/euro-input'
import { getErrorMessage } from '@/lib/error-utils'
import { formatNumber } from '@/lib/format'

const NONE = 'none'
const KINDS = ['FUEL', 'EXTRA_KM', 'CLEANING', 'TOLL', 'FINE', 'FINE_HANDLING', 'DAMAGE'] as const

const euro = (cents: number | null) =>
  cents === null ? '' : formatNumber(cents / 100, { minimumFractionDigits: 2, useGrouping: false })

/** AUT-3993: fuel price, flat fee, the account of non-taxable lines and the tax type per cost kind. */
export function LoanerChargeSettingsCard() {
  const { t } = useTranslation(['settings', 'workshop'])
  const { data, isError } = useLoanerChargeSettings()
  return (
    <div className="space-y-4 rounded-lg border bg-card p-6 shadow-sm" data-testid="loaner-charge-settings">
      <div className="flex items-center gap-1">
        <SettingsSectionHeading title={t('finance.loanerCharges.title')} />
        <InfoHint label={t('finance.loanerCharges.title')}>{t('finance.loanerCharges.info')}</InfoHint>
      </div>
      {isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('finance.loanerCharges.loadFailed')}
        </p>
      ) : null}
      {data ? <SettingsForm initial={data} /> : null}
    </div>
  )
}

function SettingsForm({ initial }: { initial: LoanerChargeSettings }) {
  const { t } = useTranslation(['settings', 'workshop'])
  const groups = useRevenueGroups()
  const update = useUpdateLoanerChargeSettings()
  const [price, setPrice] = useState(euro(initial.fuelPriceCentsPerLiter))
  const [flat, setFlat] = useState(euro(initial.fuelFlatFeeCents))
  const [groupId, setGroupId] = useState(initial.nonTaxableRevenueGroupId)
  const [taxTypes, setTaxTypes] = useState(initial.taxTypes)
  const [invalid, setInvalid] = useState(false)
  const zeroGroups = (groups.data ?? []).filter(
    (group) => (group.is_active && Number(group.tax_rate) === 0) || group.id === groupId,
  )

  async function save(event: FormEvent) {
    event.preventDefault()
    const priceCents = price.trim() ? parseEuroToCents(price) : null
    const flatCents = flat.trim() ? parseEuroToCents(flat) : null
    const bad = (price.trim() !== '' && !priceCents) || (flat.trim() !== '' && flatCents === null)
    setInvalid(bad)
    if (bad) return
    try {
      await update.mutateAsync({
        fuelPriceCentsPerLiter: priceCents,
        fuelFlatFeeCents: flatCents,
        nonTaxableRevenueGroupId: groupId,
        taxTypes,
      })
      toast.success(t('finance.loanerCharges.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('finance.loanerCharges.saveFailed')))
    }
  }

  return (
    <form className="space-y-4" noValidate onSubmit={save}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="loaner-fuel-price">{t('finance.loanerCharges.fuelPrice')}</Label>
          <Input id="loaner-fuel-price" inputMode="decimal" className="h-11" value={price} onChange={(event) => setPrice(event.target.value)} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="loaner-fuel-flat">{t('finance.loanerCharges.flatFee')}</Label>
          <Input id="loaner-fuel-flat" inputMode="decimal" className="h-11" value={flat} onChange={(event) => setFlat(event.target.value)} />
        </div>
        <div className="grid min-w-0 gap-2 sm:col-span-2">
          <Label htmlFor="loaner-non-taxable-group">{t('finance.loanerCharges.nonTaxableGroup')}</Label>
          <Select value={groupId === null ? NONE : String(groupId)} onValueChange={(next) => setGroupId(next === NONE ? null : Number(next))}>
            <SelectTrigger id="loaner-non-taxable-group" className="h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{t('finance.loanerCharges.noGroup')}</SelectItem>
              {zeroGroups.map((group) => (
                <SelectItem key={group.id} value={String(group.id)}>
                  {group.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {KINDS.map((kind) => (
          <div key={kind} className="grid min-w-0 gap-2">
            <Label htmlFor={`loaner-tax-${kind}`}>{t(`workshop:loaner.charges.kinds.${kind}`)}</Label>
            <Select
              value={taxTypes[kind]}
              onValueChange={(next) => setTaxTypes({ ...taxTypes, [kind]: next as 'STANDARD' | 'NON_TAXABLE' })}
            >
              <SelectTrigger id={`loaner-tax-${kind}`} className="h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="STANDARD">{t('finance.loanerCharges.standard')}</SelectItem>
                <SelectItem value="NON_TAXABLE">{t('finance.loanerCharges.nonTaxable')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        ))}
      </div>
      {invalid ? (
        <p role="alert" className="text-sm text-destructive">
          {t('finance.loanerCharges.amountInvalid')}
        </p>
      ) : null}
      <Button type="submit" className="h-11" disabled={update.isPending}>
        {t('finance.loanerCharges.save')}
      </Button>
    </form>
  )
}
