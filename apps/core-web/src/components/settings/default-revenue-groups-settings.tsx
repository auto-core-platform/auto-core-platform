import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useFinanceSettings, useRevenueGroups, useUpdateFinanceSettings } from '@/api/useFinance'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { selectableRevenueGroups } from '@/components/settings/selectable-revenue-groups'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'

const NONE = 'none'

type SourceField =
  | 'default_revenue_group_labor_id'
  | 'default_revenue_group_fee_id'
  | 'default_revenue_group_vehicle_margin_id'
  | 'default_revenue_group_manual_id'
  | 'default_revenue_group_vehicle_standard_id'
  | 'default_revenue_group_accessory_id'
  | 'default_revenue_group_transfer_id'

/** AUT-2595: default revenue group per fixed invoice source; revenue reports group by these. */
export function DefaultRevenueGroupsSettings() {
  const { t } = useTranslation(['settings', 'common'])
  const { data: settings } = useFinanceSettings()
  const groups = useRevenueGroups()
  const update = useUpdateFinanceSettings()

  const sources: Array<{ key: string; field: SourceField; label: string }> = [
    { key: 'labor', field: 'default_revenue_group_labor_id', label: t('finance.defaultRevenueGroups.sources.labor') },
    { key: 'fee', field: 'default_revenue_group_fee_id', label: t('finance.defaultRevenueGroups.sources.fee') },
    {
      key: 'vehicle-margin',
      field: 'default_revenue_group_vehicle_margin_id',
      label: t('finance.defaultRevenueGroups.sources.vehicleMargin'),
    },
    { key: 'manual', field: 'default_revenue_group_manual_id', label: t('finance.defaultRevenueGroups.sources.manual') },
    {
      key: 'vehicle-standard',
      field: 'default_revenue_group_vehicle_standard_id',
      label: t('finance.defaultRevenueGroups.sources.vehicleStandard'),
    },
    { key: 'accessory', field: 'default_revenue_group_accessory_id', label: t('finance.defaultRevenueGroups.sources.accessory') },
    { key: 'transfer', field: 'default_revenue_group_transfer_id', label: t('finance.defaultRevenueGroups.sources.transfer') },
  ]

  const save = async (field: SourceField, next: number | null) => {
    try {
      await update.mutateAsync({ [field]: next })
      toast.success(t('finance.defaultRevenueGroups.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('finance.defaultRevenueGroups.saveFailed')))
    }
  }

  return (
    <div className="space-y-4 rounded-lg border bg-card p-6 shadow-sm" data-testid="default-revenue-groups-settings">
      <div className="flex items-center gap-1">
        <SettingsSectionHeading title={t('finance.defaultRevenueGroups.title')} />
        <InfoHint label={t('finance.defaultRevenueGroups.title')}>{t('finance.defaultRevenueGroups.info')}</InfoHint>
      </div>
      {groups.isError ? (
        <p role="status" className="text-sm text-destructive">
          {t('finance.defaultRevenueGroups.loadFailed')}
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {sources.map(({ key, field, label }) => {
          const current = settings?.[field] ?? null
          const id = `default-revenue-group-${key}`
          return (
            <div key={key} className="grid min-w-0 gap-2">
              <Label htmlFor={id}>{label}</Label>
              <Select
                value={current === null ? NONE : String(current)}
                onValueChange={(next) => void save(field, next === NONE ? null : Number(next))}
                disabled={!settings || groups.isLoading || groups.isError || update.isPending}
              >
                <SelectTrigger id={id} className="min-h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t('finance.defaultRevenueGroups.none')}</SelectItem>
                  {selectableRevenueGroups(groups.data ?? [], current).map((group) => (
                    <SelectItem key={group.id} value={String(group.id)}>
                      {t('finance.defaultRevenueGroups.option', { name: group.name, rate: group.tax_rate })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )
        })}
      </div>
    </div>
  )
}
