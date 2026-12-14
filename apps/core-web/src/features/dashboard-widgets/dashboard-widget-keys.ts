export const dashboardWidgetKeys = {
  all: ['dashboard-widget-data'] as const,
  source: (sourceKey: string) => [...dashboardWidgetKeys.all, sourceKey] as const,
  /** Keyed by the API URL that is fetched, so widgets that need the same URL share one request. */
  /** Scoped sources append the scope digest, so rows of another scope are never reused. */
  rows: (sourceKey: string, apiUrl: string, scopeDigest?: string) =>
    scopeDigest === undefined ? ([...dashboardWidgetKeys.source(sourceKey), apiUrl] as const) : ([...dashboardWidgetKeys.source(sourceKey), apiUrl, scopeDigest] as const),
}
