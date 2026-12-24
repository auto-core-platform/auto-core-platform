import { fetchCursorListCount } from '@/api/cursor-list-fetch'
import type { components } from '@/api/generated/openapi'
import type { DashboardWidget } from '@/features/dashboard-widgets/types'

/** Count, sums and status groups the server computed over every match of a list filter. */
export type WidgetAggregate = components['schemas']['InvoiceAggregateResponseDto']

const SUM_FIELDS = ['outstanding_amount', 'total_gross'] as const
type SumField = (typeof SUM_FIELDS)[number]

function isSumField(field: string | undefined): field is SumField {
  return SUM_FIELDS.includes(field as SumField)
}

/** A sum of an amount or a diagram by status: what an aggregate answers, so no rows are needed. */
export function usesAggregate(widget: DashboardWidget): boolean {
  if (widget.displayType === 'donut') return widget.groupByField === 'status'
  return widget.displayType === 'metric' && widget.metricCalculation === 'sum' && isSumField(widget.metricField)
}

export function aggregateSum(aggregate: WidgetAggregate, field: string | undefined): number {
  return isSumField(field) ? Number(aggregate[field]) : 0
}

export function fetchWidgetAggregate(url: string, signal: AbortSignal, scopeDigest?: string): Promise<WidgetAggregate> {
  return fetchCursorListCount<WidgetAggregate>(url, signal, { expectedScopeDigest: scopeDigest })
}
