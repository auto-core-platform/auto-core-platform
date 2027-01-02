import type { TFunction } from 'i18next'
import deCommon from '../../../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../../../locales/en/common.json' with { type: 'json' }
import { widgetTemplateKey } from './default-widget-templates'
import type {
  DashboardWidget,
  DashboardWidgetDisplayType,
  DashboardWidgetMetricCalculation,
  DashboardWidgetTableSource,
} from './types'

type BuiltInTitleVariant = 'list' | 'donut' | 'metricCount' | 'metricSum' | 'legacyWidget'

type BuiltInTitleKey =
  | 'dashboard.builtInWidgetTitle.list'
  | 'dashboard.builtInWidgetTitle.vehiclesList'
  | 'dashboard.builtInWidgetTitle.donut'
  | 'dashboard.builtInWidgetTitle.metricCount'
  | 'dashboard.builtInWidgetTitle.metricSum'
  | 'dashboard.defaultWidgetName'

type BuiltInSuffixRule = {
  variant: BuiltInTitleVariant
  /** Old default names ("<source> <suffix>"), kept recognisable so saved widgets get the current title. */
  suffixes: readonly string[]
  /** Current default titles (DE and EN) a stored name may equal. */
  titleKeys: readonly BuiltInTitleKey[]
}

const BUILTIN_SUFFIX_RULES: BuiltInSuffixRule[] = [
  {
    variant: 'list',
    suffixes: ['List', 'Liste'],
    titleKeys: ['dashboard.builtInWidgetTitle.list', 'dashboard.builtInWidgetTitle.vehiclesList'],
  },
  {
    variant: 'donut',
    suffixes: ['Donut', 'Donut chart', 'Donut-Diagramm'],
    titleKeys: ['dashboard.builtInWidgetTitle.donut'],
  },
  {
    variant: 'metricCount',
    suffixes: ['Total', 'Metric', 'Metric card', 'Kennzahl', 'Gesamt'],
    titleKeys: ['dashboard.builtInWidgetTitle.metricCount'],
  },
  { variant: 'metricSum', suffixes: ['Sum', 'Summe'], titleKeys: [] },
  { variant: 'legacyWidget', suffixes: ['Widget', 'widget'], titleKeys: [] },
]

const EN_SOURCE_LABELS = enCommon.dashboard.sources as Record<string, string>
const DE_SOURCE_LABELS = deCommon.dashboard.sources as Record<string, string>
const EN_FIELD_LABELS = enCommon.dashboard.fields as Record<string, string>
const DE_FIELD_LABELS = deCommon.dashboard.fields as Record<string, string>
const EN_TITLES = enCommon.dashboard.builtInWidgetTitle as Record<string, string>
const DE_TITLES = deCommon.dashboard.builtInWidgetTitle as Record<string, string>
const VEHICLES_SOURCE_KEY = 'vehicles'

const BUILTIN_TITLE_KEY: Record<BuiltInTitleVariant, BuiltInTitleKey> = {
  list: 'dashboard.builtInWidgetTitle.list',
  donut: 'dashboard.builtInWidgetTitle.donut',
  metricCount: 'dashboard.builtInWidgetTitle.metricCount',
  metricSum: 'dashboard.builtInWidgetTitle.metricSum',
  legacyWidget: 'dashboard.defaultWidgetName',
}

function labelCandidates(sourceKey: string, storedSourceLabel: string): string[] {
  const candidates = new Set<string>()
  // A source may have a German HU/AU wording; a widget saved under either name stays a built-in one.
  for (const key of [sourceKey, `${sourceKey}_huAu`]) {
    for (const label of [EN_SOURCE_LABELS[key], DE_SOURCE_LABELS[key]]) if (label) candidates.add(label)
  }
  if (storedSourceLabel.trim()) candidates.add(storedSourceLabel.trim())
  return [...candidates]
}

function groupLabelCandidates(source: DashboardWidgetTableSource, groupByField: string | undefined): string[] {
  const field = source.fields.find((candidate) => candidate.key === groupByField)
  if (!field) return []
  const fieldKey = field.labelKey.replace('dashboard.fields.', '')
  return [EN_FIELD_LABELS[fieldKey], DE_FIELD_LABELS[fieldKey]].filter((label): label is string => Boolean(label))
}

function expandTitleTemplate(template: string | undefined, labels: string[], groups: string[]): string[] {
  if (!template) return []
  const groupChoices = template.includes('{{groupLabel}}') ? groups : ['']
  return labels.flatMap((label) =>
    groupChoices.map((group) => template.replace('{{sourceLabel}}', label).replace('{{groupLabel}}', group)),
  )
}

const VARIANT_DISPLAY_TYPE: Partial<Record<BuiltInTitleVariant, DashboardWidgetDisplayType>> = {
  list: 'list',
  donut: 'donut',
  metricCount: 'metric',
}

/** Current default titles only name a widget of the matching type; the vehicle list has its own title. */
function ruleTitleKeys(rule: BuiltInSuffixRule, widget: DashboardWidget): string[] {
  if (VARIANT_DISPLAY_TYPE[rule.variant] !== widget.displayType) return []
  const vehicleList = widget.sourceKey === VEHICLES_SOURCE_KEY && rule.variant === 'list'
  return rule.titleKeys
    .filter((key) => (key === 'dashboard.builtInWidgetTitle.vehiclesList') === vehicleList)
    .map((key) => key.slice(key.lastIndexOf('.') + 1))
}

function titleCandidates(
  rule: BuiltInSuffixRule,
  widget: DashboardWidget,
  labels: string[],
  groups: string[],
): string[] {
  const legacyNames = labels.flatMap((label) => rule.suffixes.map((suffix) => `${label} ${suffix}`))
  const currentNames = ruleTitleKeys(rule, widget).flatMap((shortKey) =>
    [DE_TITLES[shortKey], EN_TITLES[shortKey]].flatMap((template) => expandTitleTemplate(template, labels, groups)),
  )
  return [...legacyNames, ...currentNames]
}

function ruleAppliesToWidget(rule: BuiltInSuffixRule, widget: DashboardWidget): boolean {
  return rule.variant !== 'metricSum' || widget.metricCalculation === 'sum'
}

function detectBuiltInVariant(widget: DashboardWidget, source: DashboardWidgetTableSource): BuiltInTitleVariant | null {
  const name = widget.name.trim()
  const labels = labelCandidates(widget.sourceKey, widget.sourceLabel)
  const groups = groupLabelCandidates(source, widget.groupByField)
  const matchingRule = BUILTIN_SUFFIX_RULES.find(
    (rule) => ruleAppliesToWidget(rule, widget) && titleCandidates(rule, widget, labels, groups).includes(name),
  )
  return matchingRule?.variant ?? null
}

function resolveVariantForLegacyWidget(
  widget: DashboardWidget,
): Exclude<BuiltInTitleVariant, 'legacyWidget'> {
  if (widget.displayType === 'metric' && widget.metricCalculation === 'sum') {
    return 'metricSum'
  }
  if (widget.displayType === 'metric') {
    return 'metricCount'
  }
  if (widget.displayType === 'donut') {
    return 'donut'
  }
  return 'list'
}

export function defaultBuiltInWidgetTitleKey(
  displayType: DashboardWidgetDisplayType,
  metricCalculation?: DashboardWidgetMetricCalculation,
  sourceKey?: string,
): BuiltInTitleKey {
  const variant = resolveVariantForLegacyWidget({ displayType, metricCalculation } as DashboardWidget)
  if (variant === 'list' && sourceKey === VEHICLES_SOURCE_KEY) return 'dashboard.builtInWidgetTitle.vehiclesList'
  return BUILTIN_TITLE_KEY[variant]
}

/** The built-in title of a widget type: content-based ("Fahrzeuge nach Marke"), never the chart type. */
export function builtInWidgetTitle(
  t: TFunction<'common'>,
  source: DashboardWidgetTableSource,
  displayType: DashboardWidgetDisplayType,
  metricCalculation?: DashboardWidgetMetricCalculation,
  groupByField?: string,
): string {
  const sourceLabel = t(source.labelKey)
  const field = source.fields.find((candidate) => candidate.key === groupByField)
  // A donut without a grouping has nothing to say after the source name.
  if (displayType === 'donut' && !field) return sourceLabel
  const key = defaultBuiltInWidgetTitleKey(displayType, metricCalculation, source.sourceKey)
  return t(key, { sourceLabel, groupLabel: field ? t(field.labelKey) : '' })
}

export function resolveDashboardWidgetDisplayName(
  widget: DashboardWidget,
  /** Undefined for the finance cards, which have no widget source: they are always role defaults. */
  source: DashboardWidgetTableSource | undefined,
  t: TFunction<'common'>,
): string {
  const templateKey = widgetTemplateKey(widget)
  if (templateKey) return t(`dashboard.templates.${templateKey}`, { ns: 'workshop' })
  if (!source) return widget.name
  const variant = detectBuiltInVariant(widget, source)
  if (!variant) {
    return widget.name
  }
  // The legacy "<source> Widget" name follows the widget's own display type.
  const type = variant === 'legacyWidget' ? widget.displayType : variantDisplayType(variant)
  return builtInWidgetTitle(t, source, type, variantCalculation(variant, widget), widget.groupByField)
}

function variantCalculation(
  variant: BuiltInTitleVariant,
  widget: DashboardWidget,
): DashboardWidgetMetricCalculation | undefined {
  if (variant === 'metricSum') return 'sum'
  if (variant === 'metricCount') return 'count'
  return widget.metricCalculation
}

function variantDisplayType(variant: Exclude<BuiltInTitleVariant, 'legacyWidget'>): DashboardWidgetDisplayType {
  if (variant === 'donut') return 'donut'
  return variant === 'list' ? 'list' : 'metric'
}
