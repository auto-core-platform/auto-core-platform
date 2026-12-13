import { ArrowDown, ArrowUp, Edit2, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { MarginRule } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { formatPercent } from '@/lib/format'

interface ConflictProps {
  shadowedRules: ReadonlyMap<string, MarginRule>
  duplicatePriorities: ReadonlySet<number>
}

export function RuleConflictNotes({
  rule,
  shadowedRules,
  duplicatePriorities,
}: ConflictProps & { rule: MarginRule }) {
  const { t } = useTranslation('settings')
  const shadowedBy = shadowedRules.get(rule.id)?.name
  const sharedPriority = duplicatePriorities.has(rule.priority)
  return (
    <>
      {shadowedBy !== undefined && (
        <p className="text-xs font-normal text-destructive" data-testid="margin-rule-shadowed">
          {t('marginRules.conflict.shadowed', { name: shadowedBy })}
        </p>
      )}
      {sharedPriority && (
        <p className="text-xs font-normal text-warning" data-testid="margin-rule-shared-priority">
          {t('marginRules.conflict.sharedPriority')}
        </p>
      )}
    </>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  )
}

function MarginRuleCard({
  rule,
  costRange,
  conflicts,
  onEdit,
  onDelete,
}: {
  rule: MarginRule
  costRange: string
  conflicts: ConflictProps
  onEdit: (rule: MarginRule) => void
  onDelete: (rule: MarginRule) => void
}) {
  const { t } = useTranslation('settings')
  const markup =
    rule.markup_percent != null ? formatPercent(Number(rule.markup_percent), { maximumFractionDigits: 2 }) : '—'
  return (
    <li className="space-y-3 p-3" data-testid="margin-rule-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="break-words font-medium">
            <span className="mr-2 font-mono text-muted-foreground">{rule.priority}</span>
            {rule.name}
          </p>
          <RuleConflictNotes rule={rule} {...conflicts} />
          <StatusBadge
            status={rule.is_active ? 'ACTIVE' : 'INACTIVE'}
            label={rule.is_active ? t('marginRules.status.active') : t('marginRules.status.inactive')}
          />
        </div>
        <div className="flex shrink-0 gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11"
            onClick={() => onEdit(rule)}
            aria-label={t('marginRules.editAria', { name: rule.name })}
          >
            <Edit2 className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 text-destructive hover:bg-destructive/10 hover:text-destructive/80"
            onClick={() => onDelete(rule)}
            aria-label={t('marginRules.deleteAria', { name: rule.name })}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
        <Fact label={t('marginRules.columns.markup')} value={markup} />
        <Fact label={t('marginRules.columns.costRange')} value={costRange} />
        <Fact label={t('marginRules.columns.brand')} value={rule.brand?.name || '—'} />
        <Fact label={t('marginRules.columns.revenueGroup')} value={rule.revenue_group?.name || '—'} />
        <Fact
          label={t('marginRules.columns.useRrp')}
          value={rule.use_supplier_rrp ? t('marginRules.yes') : t('marginRules.no')}
        />
        <Fact
          label={t('marginRules.columns.rounding')}
          value={t(`marginRules.roundingShort.${rule.rounding}`, { defaultValue: rule.rounding })}
        />
      </dl>
    </li>
  )
}

export type MarginRuleListProps = ConflictProps & {
  rules: MarginRule[]
  costRangeLabel: (min: number | null | undefined, max: number | null | undefined) => string
  prioritySortOrder: 'asc' | 'desc'
  onToggleSort: () => void
  onEdit: (rule: MarginRule) => void
  onDelete: (rule: MarginRule) => void
}

export function MarginRuleCards({
  rules,
  shadowedRules,
  duplicatePriorities,
  costRangeLabel,
  prioritySortOrder,
  onToggleSort,
  onEdit,
  onDelete,
}: MarginRuleListProps) {
  const { t } = useTranslation('settings')
  const SortIcon = prioritySortOrder === 'asc' ? ArrowUp : ArrowDown
  return (
    <div>
      <div className="flex justify-end border-b px-3 py-1">
        <Button
          type="button"
          variant="ghost"
          className="h-11 gap-1"
          onClick={onToggleSort}
          aria-label={t('marginRules.columns.sortPriorityAria')}
        >
          {t('marginRules.columns.priority')}
          <SortIcon className="h-3.5 w-3.5" />
        </Button>
      </div>
      <ul className="divide-y">
        {rules.map((rule) => (
          <MarginRuleCard
            key={rule.id}
            rule={rule}
            costRange={costRangeLabel(rule.cost_min, rule.cost_max)}
            conflicts={{ shadowedRules, duplicatePriorities }}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ))}
      </ul>
    </div>
  )
}
