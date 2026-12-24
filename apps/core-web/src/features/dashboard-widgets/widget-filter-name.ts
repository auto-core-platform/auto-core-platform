import type { TFunction } from 'i18next'
import { WORKSHOP_ORDER_QUICK_FILTERS } from '@/api/workshop-order-filters'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { formatFieldValue, parseDataTableQueryParams } from '@/features/dashboard-widgets/utils'
import type {
  DashboardWidget,
  DashboardWidgetDisplayType,
  DashboardWidgetMetricCalculation,
  DashboardWidgetTableSource,
} from '@/features/dashboard-widgets/types'

const WIDGET_NAME_SEPARATOR = ' · '

function isQuickFilter(value: string): value is (typeof WORKSHOP_ORDER_QUICK_FILTERS)[number] {
  return (WORKSHOP_ORDER_QUICK_FILTERS as readonly string[]).includes(value)
}

function filterValueLabel(
  source: DashboardWidgetTableSource,
  field: string,
  value: string,
  t: TFunction<'common'>,
): string | null {
  if (field === 'statuses') return value.split(',').map((status) => formatStatusLabel(status.trim())).join(', ')
  if (field === 'status' && source.sourceKey === 'workshop-orders' && isQuickFilter(value)) {
    return t(`orders.list.quickFilters.${value}`, { ns: 'workshop' })
  }
  if (!source.fields.some((candidate) => candidate.key === field)) return null
  return formatFieldValue(value, source, field)
}

/** Labels of filters a list keeps under its own URL parameter (`status=SENT,APPROVED`). */
function ownParamLabels(source: DashboardWidgetTableSource, searchParams: URLSearchParams): string[] {
  return source.fields.flatMap((field) => {
    const value = field.listParam ? searchParams.get(field.listParam) : null
    if (!value) return []
    return [value.split(',').map((entry) => formatFieldValue(entry, source, field.key)).join(', ')]
  })
}

const MAX_TERM_LENGTH = 30

function truncateTerm(term: string | undefined): string | undefined {
  return term && term.length > MAX_TERM_LENGTH ? `${term.slice(0, MAX_TERM_LENGTH).trimEnd()}…` : term
}

/** Readable parts of the list's active filters and search ("Annahme", „Suche „Wien“"); ids and dates are left out. */
export function describeWidgetFilters(
  source: DashboardWidgetTableSource,
  href: string | undefined,
  t: TFunction<'common'>,
): string[] {
  if (!href) return []
  const { searchParams } = new URL(href, 'http://localhost')
  const { filters, search } = parseDataTableQueryParams(searchParams)
  const parts = filters
    .filter((filter) => filter.value.trim())
    .map((filter) => filterValueLabel(source, filter.field, filter.value.trim(), t))
    .filter((label): label is string => Boolean(label))
  parts.push(...ownParamLabels(source, searchParams))
  const term = truncateTerm(search?.trim())
  if (term) parts.push(t('dashboard.nameSearch', { term }))
  return parts
}

/** The default widget name: the built-in title plus the readable filters of the list it was created from. */
export function nameWithFilters(baseName: string, filterParts: string[]): string {
  return [baseName, ...filterParts].join(WIDGET_NAME_SEPARATOR)
}

type WidgetPresentation = {
  displayType: DashboardWidgetDisplayType
  groupByField?: string
  metricCalculation?: DashboardWidgetMetricCalculation
  metricField?: string
}

/** Only the settings that matter for the chosen display type take part in the comparison. */
function presentationKey(presentation: WidgetPresentation): string {
  const { displayType } = presentation
  if (displayType === 'donut') return `donut:${presentation.groupByField ?? ''}`
  if (displayType === 'metric') return `metric:${presentation.metricCalculation ?? 'count'}:${presentation.metricField ?? ''}`
  return 'list'
}

/** The form's current choices as a presentation: fields of other display types are ignored. */
export function presentationFromForm(
  displayType: DashboardWidgetDisplayType,
  groupByField: string,
  metricCalculation: DashboardWidgetMetricCalculation,
  metricField: string,
): WidgetPresentation {
  return { displayType, groupByField, metricCalculation, metricField: metricCalculation === 'sum' ? metricField : '' }
}

/** The widget already on the dashboard with the same source, href and presentation, if any. */
export function findIdenticalWidget(
  widgets: readonly DashboardWidget[],
  sourceKey: string,
  href: string,
  next: WidgetPresentation,
): DashboardWidget | undefined {
  const wanted = presentationKey(next)
  return widgets.find(
    (widget) => widget.sourceKey === sourceKey && widget.href === href && presentationKey(widget) === wanted,
  )
}

/** The suggested name: a list is named after its source ("Aufträge · Annahme"), other types after their built-in title. */
export function suggestedWidgetName(
  displayType: DashboardWidgetDisplayType,
  sourceLabel: string,
  builtInTitle: string,
  filterParts: string[],
): string {
  if (filterParts.length === 0) return builtInTitle
  return nameWithFilters(displayType === 'list' ? sourceLabel : builtInTitle, filterParts)
}

/** True when creating (an href is given) and the same widget is already on the dashboard. */
export function hasIdenticalWidget(
  href: string | undefined,
  widgets: readonly DashboardWidget[] = [],
  sourceKey: string,
  presentation: WidgetPresentation,
): boolean {
  return Boolean(href && findIdenticalWidget(widgets, sourceKey, href, presentation))
}
