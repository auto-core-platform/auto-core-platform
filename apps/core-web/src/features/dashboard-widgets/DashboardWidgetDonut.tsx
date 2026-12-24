import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { buildDonutSlices, type DonutGroup, type DonutSlice } from '@/features/dashboard-widgets/donut-slices'
import type { DashboardWidget, DashboardWidgetTableSource } from '@/features/dashboard-widgets/types'
import { formatFieldValue, getValueByPath, stringifyValue } from '@/features/dashboard-widgets/utils'
import { canDrillDown, segmentHref } from '@/features/dashboard-widgets/widget-drilldown'
import type { WidgetData } from '@/features/dashboard-widgets/widget-totals'

/** The tooltip follows the theme: Recharts paints it white by default. */
const TOOLTIP_STYLE = {
  backgroundColor: 'var(--popover)',
  color: 'var(--popover-foreground)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius)',
}

const ENTRY_CLASS =
  'flex min-h-11 w-full items-center gap-2 rounded-sm text-left text-sm text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/**
 * Grouped by wire value; the name is for display only, the click filters with the wire value. A server aggregate
 * counts all matches, so it wins over the fetched rows (AUT-2850).
 */
function donutGroups(data: WidgetData, source: DashboardWidgetTableSource, field: string, unknownName: string): DonutGroup[] {
  const counts = new Map<string, number>()
  if (data.aggregate) {
    for (const group of data.aggregate.groups) counts.set(group.status, group.count)
  } else {
    // A field may show another row value than it filters by (the customer's full name, AUT-2858).
    const valueKey = source.fields.find((entry) => entry.key === field)?.valueKey ?? field
    for (const row of data.rows) {
      const raw = stringifyValue(getValueByPath(row, valueKey))
      counts.set(raw, (counts.get(raw) ?? 0) + 1)
    }
  }
  return Array.from(counts, ([raw, value]) => ({ raw, value, name: formatFieldValue(raw, source, field) || unknownName }))
}

type EntryProps = {
  name: string
  value: number
  color?: string
  /** The filtered list behind the entry; without one the entry is a button. */
  href: string | null
  expanded?: boolean
  onPress: () => void
}

function DonutLegendEntry({ name, value, color, href, expanded, onPress }: EntryProps) {
  const content = (
    <>
      {color ? <span aria-hidden="true" className="size-3 shrink-0 rounded-sm" style={{ backgroundColor: color }} /> : null}
      <span className="min-w-0 break-words">{name}</span>{' '}
      <span className="ml-auto text-muted-foreground tabular-nums">{value}</span>
    </>
  )
  return (
    <li className="min-w-0">
      {href ? (
        <Link to={href} className={ENTRY_CLASS}>
          {content}
        </Link>
      ) : (
        <button type="button" className={ENTRY_CLASS} aria-expanded={expanded} onClick={onPress} data-action-exempt="ui-state">
          {content}
        </button>
      )}
    </li>
  )
}

type WidgetDonutBodyProps = {
  widget: DashboardWidget
  source: DashboardWidgetTableSource
  data: WidgetData
}

export function WidgetDonutBody({ widget, source, data }: WidgetDonutBodyProps) {
  const { t } = useTranslation('common')
  useTranslation('enums') // re-render on language change: enum labels are read from the active language
  const navigate = useNavigate()
  const [showRest, setShowRest] = useState(false)
  const [unfilterable, setUnfilterable] = useState<string | null>(null)
  const field = widget.groupByField
  const slices = useMemo(
    () =>
      field
        ? buildDonutSlices(donutGroups(data, source, field, t('dashboard.unknownGroup')), (count) =>
            t('dashboard.donutOther', { count }),
          )
        : [],
    [data, t, source, field],
  )

  // A value the list cannot filter by has no link: it must not open the unfiltered list on its own.
  const listParam = source.fields.find((entry) => entry.key === field)?.listParam
  const hrefFor = (slice: DonutGroup & Pick<DonutSlice, 'rest'>) =>
    field && !slice.rest && canDrillDown(source, field, slice.raw) ? segmentHref(widget.href, field, slice.raw, listParam) : null

  /** What an entry without a filtered list does: open the other values, or say that this one cannot be filtered. */
  const press = (slice: DonutGroup & Pick<DonutSlice, 'rest'>) => {
    setUnfilterable(slice.rest ? null : slice.name)
    if (slice.rest) setShowRest((open) => !open)
  }

  const rest = slices.find((slice) => slice.rest)?.rest

  return (
    <div className="space-y-2">
      <div className="h-[200px]" data-testid="widget-donut-chart">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={slices}
              dataKey="value"
              nameKey="name"
              outerRadius={85}
              onClick={(_, index) => {
                const slice = slices[index]
                const href = hrefFor(slice)
                if (href) navigate(href)
                else press(slice)
              }}
            >
              {slices.map((slice) => (
                <Cell key={`${widget.id}-${slice.rest ? 'rest' : `value-${slice.raw}`}`} fill={slice.color} stroke="var(--card)" />
              ))}
            </Pie>
            <Tooltip contentStyle={TOOLTIP_STYLE} itemStyle={{ color: 'var(--popover-foreground)' }} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="grid grid-cols-2 gap-x-4" data-testid="widget-donut-legend">
        {slices.map((slice) => (
          <DonutLegendEntry
            key={slice.rest ? 'rest' : `value-${slice.raw}`}
            name={slice.name}
            value={slice.value}
            color={slice.color}
            href={hrefFor(slice)}
            expanded={slice.rest ? showRest : undefined}
            onPress={() => press(slice)}
          />
        ))}
      </ul>
      {rest && showRest ? (
        <ul className="max-h-56 overflow-y-auto border-t px-1" data-testid="widget-donut-rest">
          {rest.map((group) => (
            <DonutLegendEntry
              key={group.raw}
              name={group.name}
              value={group.value}
              href={hrefFor(group)}
              onPress={() => press(group)}
            />
          ))}
        </ul>
      ) : null}
      {/* Always present: screen readers often miss a status region that is inserted together with its text. */}
      <div role="status" className="text-sm text-muted-foreground">
        {unfilterable ? t('dashboard.donutNoFilter', { name: unfilterable }) : null}
      </div>
      {unfilterable ? (
        <Link
          to={widget.href}
          className="flex min-h-11 items-center rounded-sm text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('dashboard.openFullList')}
        </Link>
      ) : null}
    </div>
  )
}
