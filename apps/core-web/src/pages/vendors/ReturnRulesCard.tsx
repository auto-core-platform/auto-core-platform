import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Pencil, Trash2 } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { useBrands } from '@/api/brands'
import { useRemoveReturnRule, useReturnRules, useSaveReturnRule, type SupplierReturnRule } from '@/api/supplier-returns'
import type { Vendor } from '@/api/types'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createReturnRuleActions } from '@/features/actions/supplier-return-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatPercent } from '@/lib/format'
import { ReturnDialog, TextField } from '@/pages/supplier-returns/ReturnDialog'
import { readQuantity } from '@/pages/supplier-returns/return-forms'
import { SelectField } from './order-setup/SelectField'

const NO_RECORD = {}

/** Days may stay empty (no window); the deduction is 0 to 100 percent. */
function readRule(days: string, percent: string) {
  const dayValue = days.trim() ? readQuantity(days) : null
  const percentValue = readQuantity(percent)
  const badDays = Boolean(days.trim()) && !(dayValue !== null && Number.isInteger(dayValue) && dayValue <= 3650)
  const badPercent = percentValue === null || percentValue > 100
  return { dayValue, percentValue, problem: badDays ? ('days' as const) : badPercent ? ('percent' as const) : null }
}

/** The stored rule as field texts. */
function ruleTexts(rule: SupplierReturnRule | null) {
  return {
    brandId: rule?.brandId ? String(rule.brandId) : '',
    days: rule?.returnDays != null ? String(rule.returnDays) : '',
    percent: rule ? String(rule.deductionPercent) : '0',
  }
}

function RuleDialog({ vendor, rule, onClose }: { vendor: Vendor; rule: SupplierReturnRule | null; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const { data: allBrands = [] } = useBrands()
  const brands = vendor.supportedBrands?.length ? vendor.supportedBrands : allBrands
  const save = useSaveReturnRule()
  const [brandId, setBrandId] = useState(ruleTexts(rule).brandId)
  const [days, setDays] = useState(ruleTexts(rule).days)
  const [percent, setPercent] = useState(ruleTexts(rule).percent)
  const { dayValue, percentValue, problem } = readRule(days, percent)
  return (
    <ReturnDialog
      title={t(rule ? 'supplierReturns.rules.edit' : 'supplierReturns.rules.add')}
      submitLabel={t('supplierReturns.save')}
      reason={problem ? t(`supplierReturns.problems.${problem}`) : null}
      pending={save.isPending}
      onSubmit={() => save.mutateAsync({
        vendorId: vendor.id,
        brandId: brandId ? Number(brandId) : null,
        returnDays: dayValue,
        deductionPercent: percentValue!,
      })}
      onClose={onClose}
    >
      {rule ? (
        <p className='text-sm font-medium'>{rule.brandName ?? t('supplierReturns.rules.allBrands')}</p>
      ) : (
        <SelectField
          id='return-rule-brand'
          label={t('supplierReturns.rules.brand')}
          value={brandId}
          options={[{ value: '', label: t('supplierReturns.rules.allBrands') }, ...brands.map((brand) => ({ value: String(brand.id), label: brand.name }))]}
          onChange={setBrandId}
        />
      )}
      <TextField id='return-rule-days' inputMode='numeric' label={t('supplierReturns.rules.days')} value={days} onChange={setDays} />
      <TextField id='return-rule-percent' inputMode='decimal' required label={t('supplierReturns.rules.percent')} value={percent} onChange={setPercent} />
    </ReturnDialog>
  )
}

function RuleRow({ rule, onEdit }: { rule: SupplierReturnRule; onEdit: () => void }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const remove = useRemoveReturnRule()
  const actions = createReturnRuleActions(t)
  const name = rule.brandName ?? t('supplierReturns.rules.allBrands')
  const runContext = {
    add: () => {},
    edit: onEdit,
    remove: () => remove.mutate(rule.id, { onError: (error) => toast.error(getErrorMessage(error)) }),
  }
  const shared = { record: NO_RECORD, runContext, access, variant: 'ghost' as const, size: 'icon' as const, iconClassName: 'mr-0', labelClassName: 'sr-only', className: 'min-h-11 min-w-11' }
  return (
    <li className='flex items-center justify-between gap-2 py-2' data-testid='return-rule'>
      <div className='min-w-0'>
        <p className='font-medium'>{name}</p>
        <p className='text-muted-foreground'>
          {[
            rule.returnDays != null && t('supplierReturns.rules.daysValue', { count: rule.returnDays }),
            t('supplierReturns.line.deduction', { percent: formatPercent(rule.deductionPercent) }),
          ].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className='flex shrink-0 gap-1'>
        <RegistryActionButton action={actions.edit} icon={Pencil} label={t('orderSetup.editNamed', { name })} {...shared} />
        <RegistryActionButton action={actions.remove} icon={Trash2} label={t('orderSetup.removeNamed', { name })} {...shared} />
      </div>
    </li>
  )
}

/** AUT-3298: return window and usual deduction per supplier and brand. */
export function ReturnRulesCard({ vendor }: { vendor: Vendor }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const rules = useReturnRules(vendor.id)
  /** `undefined`: closed, `null`: a new one. */
  const [editing, setEditing] = useState<SupplierReturnRule | null | undefined>(undefined)
  const actions = createReturnRuleActions(t)
  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
        <div className='flex items-center gap-1'>
          <CardTitle className='text-base font-semibold'>{t('supplierReturns.rules.title')}</CardTitle>
          <InfoHint label={t('supplierReturns.rules.hintLabel')}>{t('supplierReturns.rules.ruleInfo')}</InfoHint>
        </div>
        <RegistryActionButton action={actions.add} record={NO_RECORD} runContext={{ add: () => setEditing(null), edit: () => {}, remove: () => {} }} access={access} className='min-h-11' />
      </CardHeader>
      <CardContent className='text-sm'>
        {rules.isError && <p role='alert' className='text-destructive'>{t('supplierReturns.loadFailed')}</p>}
        {rules.data?.length === 0 && <p className='text-muted-foreground'>{t('supplierReturns.rules.empty')}</p>}
        <ul className='divide-y'>
          {rules.data?.map((rule) => <RuleRow key={rule.id} rule={rule} onEdit={() => setEditing(rule)} />)}
        </ul>
      </CardContent>
      {editing !== undefined && <RuleDialog vendor={vendor} rule={editing} onClose={() => setEditing(undefined)} />}
    </Card>
  )
}
