import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import type { DashboardWidget, DashboardWidgetTableSource } from '@/features/dashboard-widgets/types'
import { formatFieldValue, getValueByPath, stringifyValue, toNumber } from '@/features/dashboard-widgets/utils'
import { resolveDashboardWidgetDisplayName } from '@/features/dashboard-widgets/widget-display-name'
import { OpenOrdersByStatusBars } from '@/features/dashboard-widgets/OpenOrdersByStatusBars'
import { isOpenOrdersByStatusWidget } from '@/features/dashboard-widgets/open-orders-by-status'
import { canDrillDown, segmentHref } from '@/features/dashboard-widgets/widget-drilldown'
import { aggregateSum } from '@/features/dashboard-widgets/widget-aggregate'
import { isTruncated, widgetCount, type WidgetData } from '@/features/dashboard-widgets/widget-totals'
import { formatCurrency, formatDate, formatDateTime, formatNumber, normalizeForSearch } from '@/lib/format'

/** The five chart tokens of the theme (`--chart-1` … `--chart-5`); they switch with light and dark. */
const DONUT_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)']

/** Tooltip and legend follow the theme: Recharts paints them white by default. */
const TOOLTIP_STYLE = {
  backgroundColor: 'var(--popover)',
  color: 'var(--popover-foreground)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius)',
}

type WidgetBodyProps = {
  widget: DashboardWidget
  source: DashboardWidgetTableSource
  data: WidgetData
}

/** Only status fields are left out when shared: other values (customer type, due month) carry information in every row. */
const STATUS_ENUM_FORMATS = new Set(['status', 'pickerlStatus', 'estimateStatus'])

/** Preview fields of a list; a status field every row shares is left out, as it would repeat in each line. */
function visiblePreviewFields(rows: unknown[], source: DashboardWidgetTableSource): string[] {
  const fieldKeys = source.listPreviewFields.length > 0 ? source.listPreviewFields : source.fields.map((field) => field.key)
  if (rows.length < 2) return fieldKeys
  const enumKeys = new Set(source.fields.filter((field) => field.enumFormat && STATUS_ENUM_FORMATS.has(field.enumFormat)).map((field) => field.key))
  return fieldKeys.filter((fieldKey) => {
    if (!enumKeys.has(fieldKey)) return true
    const values = new Set(rows.map((row) => stringifyValue(getValueByPath(row, fieldKey))))
    return values.size > 1
  })
}

function formatPreviewValue(row: unknown, source: DashboardWidgetTableSource, fieldKey: string, t: TFunction<'common'>): string {
  const text = formatFieldValue(getValueByPath(row, fieldKey), source, fieldKey)
  const format = source.previewFormats?.[fieldKey]
  if (!text || !format) return text
  if (format === 'dateTime') return formatDateTime(text)
  if (format === 'dueDate') return t('dashboard.dueOn', { date: formatDate(text) })
  return t('dashboard.openAmount', { amount: formatCurrency(Number(text)) })
}

function renderListPreviewRow(row: unknown, source: DashboardWidgetTableSource, fieldKeys: string[], t: TFunction<'common'>): string {
  const text = fieldKeys
    .map((fieldKey) => formatPreviewValue(row, source, fieldKey, t))
    .filter(Boolean)
    .join(' · ')
  return text || t('dashboard.noPreviewData')
}

function WidgetListBody({ widget, source, data }: WidgetBodyProps) {
  const { t } = useTranslation('common')
  useTranslation('enums') // re-render on language change: enum labels are read from the active language
  const shownRows = data.rows.slice(0, 5)
  const fieldKeys = visiblePreviewFields(shownRows, source)
  return (
    <>
      <ul className="space-y-2">
        {shownRows.map((row, index) => {
          const text = renderListPreviewRow(row, source, fieldKeys, t)
          const href = source.detailHref?.(row) ?? null
          return (
            <li key={`${widget.id}-row-${index}`} className="text-sm text-foreground border-b last:border-b-0">
              {href ? (
                <Link
                  to={href}
                  className="flex min-h-11 items-center rounded-sm py-2 [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {text}
                </Link>
              ) : (
                <span className="block pb-2 [overflow-wrap:anywhere]">{text}</span>
              )}
            </li>
          )
        })}
      </ul>
      <Link
        to={widget.href}
        className="flex min-h-11 items-center rounded-sm text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="widget-list-open-all"
      >
        {t('dashboard.openFullList')}
      </Link>
    </>
  )
}

function sumOfRows(rows: unknown[], field: string): number {
  return rows.reduce<number>((sum, row) => sum + toNumber(getValueByPath(row, field)), 0)
}

function sumValue(widget: DashboardWidget, data: WidgetData): number {
  return data.aggregate ? aggregateSum(data.aggregate, widget.metricField) : sumOfRows(data.rows, widget.metricField ?? '')
}

type DonutSegment = { raw: string; name: string; value: number }

/** Grouped by wire value; the label is for display only, the click filters with the wire value. */
function donutSegments(data: WidgetData, source: DashboardWidgetTableSource, field: string, unknownLabel: string): DonutSegment[] {
  const counts = new Map<string, number>()
  if (data.aggregate) {
    for (const group of data.aggregate.groups) counts.set(group.status, group.count)
  } else {
    const valueKey = source.fields.find((entry) => entry.key === field)?.valueKey ?? field
    for (const row of data.rows) {
      const raw = stringifyValue(getValueByPath(row, valueKey))
      counts.set(raw, (counts.get(raw) ?? 0) + 1)
    }
  }
  return Array.from(counts, ([raw, value]) => ({ raw, value, name: formatFieldValue(raw, source, field) || unknownLabel }))
}

function formatMetric(widget: DashboardWidget, value: number, fieldType: string | undefined): string {
  if (widget.metricCalculation !== 'sum') return `${value}`
  if (fieldType !== 'currency') return formatNumber(value)
  const currency = (widget as { metricCurrency?: unknown }).metricCurrency
  return formatCurrency(value, typeof currency === 'string' ? currency : 'EUR')
}

function WidgetMetricBody({ widget, source, data }: WidgetBodyProps) {
  const { t } = useTranslation('common')
  const navigate = useNavigate()
  const isSum = widget.metricCalculation === 'sum' && Boolean(widget.metricField)
  const count = widgetCount(data)
  const value = isSum ? sumValue(widget, data) : count.value
  const fieldType = source.fields.find((field) => field.key === widget.metricField)?.type
  // The stored label is a snapshot (source key or English name): always show the translated source name.
  const sourceLabel = t(source.labelKey)
  // The card title above already names the source: a caption under the number only when it adds something.
  const displayName = resolveDashboardWidgetDisplayName(widget, source, t)
  const caption = widget.metricCalculation === 'sum' ? t('dashboard.summedValue') : sourceLabel
  const showCaption = !normalizeForSearch(displayName).includes(normalizeForSearch(caption))

  return (
    <button
      type="button"
      className="w-full rounded-lg border border-transparent py-8 text-center transition hover:border-border"
      onClick={() => navigate(widget.href)}
      title={t('dashboard.openSourceTitle')}
    >
      <div className="text-4xl font-bold tracking-tight">
        {isSum ? formatMetric(widget, value, fieldType) : `${value}${count.isLowerBound ? '+' : ''}`}
      </div>
      {showCaption ? <div className="mt-2 text-xs uppercase tracking-wide text-muted-foreground">{caption}</div> : null}
    </button>
  )
}

function WidgetDonutBody({ widget, source, data }: WidgetBodyProps) {
  const { t } = useTranslation('common')
  useTranslation('enums')
  const navigate = useNavigate()
  const donutData = useMemo(
    () => (widget.groupByField ? donutSegments(data, source, widget.groupByField, t('dashboard.unknownGroup')) : []),
    [data, t, source, widget.groupByField],
  )

  return (
    <div className="h-[280px]">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={donutData}
            dataKey="value"
            nameKey="name"
            outerRadius={85}
            onClick={(entry) => {
              if (!widget.groupByField) return
              const raw = (entry.payload as { raw?: string } | undefined)?.raw ?? ''
              // A segment the list cannot filter by stays inert: it must not open the unfiltered list.
              if (!canDrillDown(source, widget.groupByField, raw)) return
              const listParam = source.fields.find((field) => field.key === widget.groupByField)?.listParam
              navigate(segmentHref(widget.href, widget.groupByField, raw, listParam))
            }}
          >
            {donutData.map((entry, index) => (
              <Cell key={`${widget.id}-${entry.raw}`} fill={DONUT_COLORS[index % DONUT_COLORS.length]} stroke="var(--card)" />
            ))}
          </Pie>
          <Tooltip contentStyle={TOOLTIP_STYLE} itemStyle={{ color: 'var(--popover-foreground)' }} />
          <Legend verticalAlign="bottom" align="center" formatter={(value) => <span className="text-foreground">{value}</span>} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  )
}

/** What a widget shows without rows: no data, or, after a truncated fetch, that only the fetched part had no match. */
export function WidgetEmptyMessage({ data }: { data: WidgetData | undefined }) {
  const { t } = useTranslation('common')
  const isPartial = data ? isTruncated(data) : false
  return (
    <p className="text-sm text-muted-foreground" data-testid={isPartial ? 'widget-partial-empty' : undefined}>
      {data && isPartial
        ? t('dashboard.noWidgetDataPartial', { count: data.fetchedCount, total: data.total })
        : t('dashboard.noWidgetData')}
    </p>
  )
}

/** Instead of a partial sum or diagram: how much was loaded, and the list that has everything. */
export function WidgetWithheldMessage({ widget, data }: { widget: DashboardWidget; data: WidgetData }) {
  const { t } = useTranslation('common')
  const key = widget.displayType === 'donut' ? 'dashboard.partialChartWithheld' : 'dashboard.partialSumWithheld'
  return (
    <>
      <p className="text-sm font-medium text-foreground" data-testid="widget-partial-withheld">
        {t(key, { count: data.fetchedCount, total: data.total })}
      </p>
      <Link
        to={widget.href}
        className="flex min-h-11 items-center rounded-sm text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t('dashboard.openFullList')}
      </Link>
    </>
  )
}

/** The body of a widget card for its display type. */
export function WidgetBody(props: WidgetBodyProps) {
  switch (props.widget.displayType) {
    case 'list':
      return <WidgetListBody {...props} />
    case 'metric':
      return <WidgetMetricBody {...props} />
    case 'donut':
      // The open-orders role default is a bar list: counts stay visible and every status is a link (AUT-2863).
      return isOpenOrdersByStatusWidget(props.widget) ? (
        <OpenOrdersByStatusBars href={props.widget.href} source={props.source} rows={props.data.rows} />
      ) : (
        <WidgetDonutBody {...props} />
      )
    default:
      return null
  }
}
