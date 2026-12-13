import { ArrowDown, ArrowUp, Edit2, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { MarginRuleCards, RuleConflictNotes, type MarginRuleListProps } from '@/components/settings/MarginRuleCards'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useIsBelowWidth } from '@/hooks/use-mobile'
import { formatPercent } from '@/lib/format'

// The 10-column table is ~900px wide: phones and tablets get cards (like the revenue groups).
const COMPACT_BREAKPOINT = 1280

function MarginRuleTable({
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
  return (
    <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-20">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 font-medium hover:text-foreground transition-colors"
                    onClick={onToggleSort}
                    aria-label={t('marginRules.columns.sortPriorityAria')}
                  >
                    <span>{t('marginRules.columns.priority')}</span>
                    {prioritySortOrder === 'asc' ? (
                      <ArrowUp className="h-3.5 w-3.5" />
                    ) : (
                      <ArrowDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                </TableHead>
                <TableHead>{t('marginRules.columns.name')}</TableHead>
                <TableHead>{t('marginRules.columns.brand')}</TableHead>
                <TableHead>{t('marginRules.columns.revenueGroup')}</TableHead>
                <TableHead>{t('marginRules.columns.costRange')}</TableHead>
                <TableHead>{t('marginRules.columns.markup')}</TableHead>
                <TableHead>{t('marginRules.columns.useRrp')}</TableHead>
                <TableHead>{t('marginRules.columns.rounding')}</TableHead>
                <TableHead>{t('marginRules.columns.status')}</TableHead>
                <TableHead className="text-right">{t('marginRules.columns.actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rules.map((rule) => (
                  <TableRow key={rule.id}>
                    <TableCell className="font-mono font-medium">{rule.priority}</TableCell>
                    <TableCell className="font-medium">
                      {rule.name}
                      <RuleConflictNotes
                        rule={rule}
                        shadowedRules={shadowedRules}
                        duplicatePriorities={duplicatePriorities}
                      />
                    </TableCell>
                    <TableCell>{rule.brand?.name || '—'}</TableCell>
                    <TableCell>{rule.revenue_group?.name || '—'}</TableCell>
                    <TableCell>{costRangeLabel(rule.cost_min, rule.cost_max)}</TableCell>
                    <TableCell>{rule.markup_percent != null ? formatPercent(Number(rule.markup_percent), { maximumFractionDigits: 2 }) : '—'}</TableCell>
                    <TableCell>{rule.use_supplier_rrp ? t('marginRules.yes') : t('marginRules.no')}</TableCell>
                    <TableCell>{t(`marginRules.roundingShort.${rule.rounding}`, { defaultValue: rule.rounding })}</TableCell>
                    <TableCell>
                      <StatusBadge
                        status={rule.is_active ? 'ACTIVE' : 'INACTIVE'}
                        label={rule.is_active ? t('marginRules.status.active') : t('marginRules.status.inactive')}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onEdit(rule)}
                          aria-label={t('marginRules.editAria', { name: rule.name })}
                        >
                          <Edit2 className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-destructive hover:text-destructive/80 hover:bg-destructive/10"
                          onClick={() => onDelete(rule)}
                          aria-label={t('marginRules.deleteAria', { name: rule.name })}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
              ))}
            </TableBody>
          </Table>
    </div>
  )
}

export function MarginRuleList(props: MarginRuleListProps) {
  const isCompact = useIsBelowWidth(COMPACT_BREAKPOINT)
  return isCompact ? <MarginRuleCards {...props} /> : <MarginRuleTable {...props} />
}
