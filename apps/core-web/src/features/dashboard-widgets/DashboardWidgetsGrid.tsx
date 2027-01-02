import { useCallback, useMemo, useState, useEffect, type ReactNode } from 'react'
import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { hasInspectionDueList } from '@/lib/i18n/inspection-wording'
import { SiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import { InfoHint } from '@/components/ui/info-hint'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import type { Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import { ArrowDown, ArrowUp, MoreHorizontal, Pencil } from 'lucide-react'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { DashboardWidgetsToolbar } from '@/features/dashboard-widgets/DashboardWidgetsToolbar'
import { widgetTemplateKey } from '@/features/dashboard-widgets/default-widget-templates'
import { DashboardWidgetDialog } from '@/features/dashboard-widgets/DashboardWidgetDialog'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { AddWidgetSourceDialog } from '@/features/dashboard-widgets/AddWidgetSourceDialog'
import { dashboardWidgetKeys } from '@/features/dashboard-widgets/dashboard-widget-keys'
import {
  fetchWidgetRows,
  filterWidgetRows,
  resolveWidgetRequest,
  type WidgetRequest,
  type WidgetRowsResult,
} from '@/features/dashboard-widgets/data-source-registry'
import { useDashboardWidgets } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { useRoleDefaultWidgets } from '@/features/dashboard-widgets/use-role-default-widgets'
import { useWidgetRemoval, type WidgetRemoval } from '@/features/dashboard-widgets/use-widget-removal'
import { WidgetRemoveButton } from '@/features/dashboard-widgets/WidgetRemoveButton'
import type { DashboardWidget, DashboardWidgetTableSource } from '@/features/dashboard-widgets/types'
import { FinanceCardBody } from '@/features/dashboard-widgets/FinanceCardBody'
import { isFinanceWidget, resolveFinanceCard, type FinanceCard } from '@/features/dashboard-widgets/finance-cards'
import { WidgetBody, WidgetEmptyMessage, WidgetWithheldMessage } from '@/features/dashboard-widgets/DashboardWidgetBodies'
import { usesAggregate } from '@/features/dashboard-widgets/widget-aggregate'
import { isPartialResult, isWithheldResult, isZeroMetric, matchCount, type WidgetData } from '@/features/dashboard-widgets/widget-totals'
import { resolveDashboardWidgetDisplayName } from '@/features/dashboard-widgets/widget-display-name'
import { retryScopeHandshake } from '@/auth/scope-context-client'
import { useScopeContextDigest, useScopeContextQuarantined, useScopeContextReady, useScopeExplicitRefreshRequired, useScopeHandshakeBlocking } from '@/auth/use-scope-context-digest'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { hasUtcDayChanged } from '@/lib/date-utils'
import { quarterHourOf, useQuarterHour, useSiteDay } from '@/hooks/use-site-day'

const PICKERL_DUE_SOURCE_KEY = 'pickerl-due'

type DashboardWidgetsGridProps = {
  sourcesByKey: Record<string, DashboardWidgetTableSource>
  /** A fixed card that belongs to today's work: shown after the day widgets, first when there are none. */
  dayCard?: ReactNode
}

const NO_ROWS: WidgetRowsResult = { rows: [], total: 0 }

/** Day parameters the API resolves itself, in the time zone of the site. */
const SITE_DAY_PARAM = /[?&](workshopDay=today|when=(today|tomorrow))(&|$)/

/** Some lists filter by the viewer's active site ("to do" transfers). */
function useActiveSiteId(): string | null {
  return useAuthSession().data?.activeSiteId ?? null
}

function widgetApiUrl(widget: DashboardWidget, request: WidgetRequest | null): string | undefined {
  return (usesAggregate(widget) ? request?.aggregateUrl : undefined) ?? request?.apiUrl
}

function toWidgetData(result: WidgetRowsResult, request: WidgetRequest | null, activeSiteId: string | null): WidgetData {
  return {
    rows: filterWidgetRows(result.rows, request, { activeSiteId }),
    fetchedCount: result.aggregate ? result.total : result.rows.length,
    total: result.total,
    aggregate: result.aggregate,
    hasClientFilters: request?.hasClientOnlyFilters ?? false,
    unsupportedFilters: request?.unsupportedFilters ?? [],
  }
}

/** Widgets on the same source and API URL share one request; their own filters are applied to the shared rows. */
function useWidgetRows(widget: DashboardWidget) {
  // "today" / "overdue" links resolve against the site day: a new day builds a new request (and query key) by itself.
  const siteDay = useSiteDay()
  const request = useMemo(() => resolveWidgetRequest(widget.href, siteDay), [widget.href, siteDay])
  const activeSiteId = useActiveSiteId()
  // Sums and diagrams ask the server for totals over every match where it has them.
  const apiUrl = widgetApiUrl(widget, request)
  const select = useCallback((result: WidgetRowsResult) => toWidgetData(result, request, activeSiteId), [activeSiteId, request])

  const scoped = request?.scoped ?? false
  const { digest, ready: scopeReady, held } = useWidgetScope()

  const query = useQuery({
    queryKey: dashboardWidgetKeys.rows(widget.sourceKey, apiUrl ?? widget.href, scoped ? (digest ?? '') : undefined),
    // Scoped reads wait for the handshake: without the header the API answers 428.
    enabled: !scoped || scopeReady,
    queryFn: ({ signal }) => (apiUrl ? fetchWidgetRows(apiUrl, widget.sourceKey, scoped ? { signal, digest } : undefined) : NO_ROWS),
    select,
    staleTime: 1000 * 60 * 5, // 5 minutes
    // Realtime events and mutations refresh the rows, so returning to the tab does not refetch every widget list. The
    // Pickerl due status depends on the current day, though, so data from an earlier day is refreshed when the tab is
    // shown again.
    refetchOnWindowFocus: (query) =>
      widget.sourceKey === PICKERL_DUE_SOURCE_KEY && hasUtcDayChanged(query.state.dataUpdatedAt) ? 'always' : false,
  })

  useSiteTodayRefresh(apiUrl, query)

  return withScopeWait(query, scoped && !scopeReady && query.data === undefined, scoped && held)
}

/**
 * AUT-2872: a `workshopDay=today` or `when=today` URL does not change at midnight, and the web does not know the time
 * zone of the site, so its rows are read again once a new quarter hour has begun.
 */
function useSiteTodayRefresh(apiUrl: string | null | undefined, { dataUpdatedAt, refetch }: { dataUpdatedAt: number; refetch: (options: { cancelRefetch: boolean }) => unknown }) {
  const quarterHour = useQuarterHour()
  const followsSiteDay = SITE_DAY_PARAM.test(apiUrl ?? '')
  useEffect(() => {
    // Widgets with the same URL share the read that is already running.
    if (followsSiteDay && dataUpdatedAt > 0 && quarterHourOf(dataUpdatedAt) < quarterHour) void refetch({ cancelRefetch: false })
  }, [followsSiteDay, quarterHour, dataUpdatedAt, refetch])
}

/** The scope context a scoped widget read needs: its digest, whether reads may start, and whether the handshake failed. */
function useWidgetScope() {
  const digest = useScopeContextDigest()
  const handshakeDone = useScopeContextReady()
  const quarantined = useScopeContextQuarantined()
  const blocking = useScopeHandshakeBlocking()
  const refreshRequired = useScopeExplicitRefreshRequired()
  // Held until the user retries: no scope yet after a failed handshake, or a quarantine only an explicit refresh lifts.
  return { digest, ready: handshakeDone && !quarantined, held: blocking || (quarantined && refreshRequired) }
}

/**
 * A scoped read held back by the gate is "loading", never "no data". A held scope (failed handshake, or a quarantine
 * that needs an explicit refresh) is an error with a retry, and the rows of the held scope are not shown.
 */
function withScopeWait(query: { data?: WidgetData; isLoading: boolean; error: unknown; refetch: () => unknown }, waiting: boolean, held: boolean) {
  if (held) {
    return { data: undefined, isLoading: false, error: new Error('Scope context unavailable'), refetch: retryScopeHandshake }
  }
  return { data: query.data, isLoading: query.isLoading || waiting, error: query.error, refetch: query.refetch }
}

type WidgetCardState = {
  data: WidgetData | undefined
  isLoading: boolean
  error: unknown
  refetch: () => unknown
}

function WidgetCardBody({
  widget,
  source,
  state,
}: {
  widget: DashboardWidget
  source: DashboardWidgetTableSource
  state: WidgetCardState
}) {
  const { t } = useInspectionTranslation('common')
  const { data, isLoading, error, refetch } = state
  if (isLoading) return <p className="text-sm text-muted-foreground">{t('dashboard.loadingWidget')}</p>
  if (error) {
    return <DashboardCardError showPlaceholder={false} message={t('dashboard.loadWidgetFailed')} onRetry={() => void refetch()} />
  }
  if (data && data.unsupportedFilters.length > 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="widget-unsupported-filter">
        {t('dashboard.unsupportedFilter', { filters: data.unsupportedFilters.join(', ') })}
      </p>
    )
  }
  if (!data || (matchCount(data) === 0 && !isZeroMetric(widget, data))) return <WidgetEmptyMessage data={data} />
  if (isWithheldResult(widget, data)) return <WidgetWithheldMessage widget={widget} data={data} />
  return (
    <>
      <WidgetBody widget={widget} source={source} data={data} />
      {isPartialResult(widget, data) ? (
        <p className="mt-2 text-xs text-muted-foreground" data-testid="widget-partial-hint">
          {t('dashboard.partialResult', {
            count: data.fetchedCount,
            total: data.total,
          })}
        </p>
      ) : null}
    </>
  )
}

type WidgetNeighbours = { previousId?: string; nextId?: string }

function WidgetMenu({
  widget,
  source,
  displayName,
  neighbours,
}: {
  widget: DashboardWidget
  /** Finance cards have no editable source: their menu only moves them. */
  source?: DashboardWidgetTableSource
  displayName: string
  neighbours: WidgetNeighbours
}) {
  const { t } = useInspectionTranslation('common')
  const { updateWidget, swapWidgets } = useDashboardWidgets()
  const [editOpen, setEditOpen] = useState(false)
  const itemClass = 'min-h-11 gap-2'

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label={t('dashboard.widgetMenuAria', { name: displayName })}>
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {source ? (
            <DropdownMenuItem className={itemClass} onSelect={() => setEditOpen(true)}>
              <Pencil className="h-4 w-4" />
              {t('dashboard.editWidget')}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            className={itemClass}
            disabled={!neighbours.previousId}
            onSelect={() => neighbours.previousId && swapWidgets(widget.id, neighbours.previousId)}
          >
            <ArrowUp className="h-4 w-4" />
            {t('dashboard.moveWidgetUp')}
          </DropdownMenuItem>
          <DropdownMenuItem
            className={itemClass}
            disabled={!neighbours.nextId}
            onSelect={() => neighbours.nextId && swapWidgets(widget.id, neighbours.nextId)}
          >
            <ArrowDown className="h-4 w-4" />
            {t('dashboard.moveWidgetDown')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {source ? (
        <DashboardWidgetDialog
          open={editOpen}
          onOpenChange={setEditOpen}
          source={source}
          widget={widget}
          onSubmit={(values) => {
            updateWidget(widget.id, values)
            toast.success(t('dashboard.widgetUpdated'))
            setEditOpen(false)
          }}
        />
      ) : null}
    </>
  )
}

/** Title (opens the list behind the card), menu and remove button around a card body. */
function WidgetCardFrame({
  widget,
  source,
  displayName,
  href,
  neighbours,
  removal,
  children,
}: {
  widget: DashboardWidget
  source?: DashboardWidgetTableSource
  displayName: string
  href: string
  neighbours: WidgetNeighbours
  removal: WidgetRemoval
  children: ReactNode
}) {
  const { t } = useInspectionTranslation('common')
  const navigate = useNavigate()

  return (
    <Card
      className="h-full focus-visible:ring-2 focus-visible:ring-ring data-[highlight=true]:ring-2 data-[highlight=true]:ring-primary"
      data-widget-id={widget.id}
      role="group"
      aria-label={displayName}
      tabIndex={-1}
    >
      <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2 max-sm:p-4 max-sm:pb-1">
        <div className="min-w-0">
          <button
            type="button"
            className="text-left max-sm:inline-flex max-sm:min-h-11 max-sm:items-center pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
            onClick={() => navigate(href)}
            title={t('dashboard.openSourceTitle')}
          >
            <CardTitle className="text-base font-semibold hover:text-primary transition-colors">{displayName}</CardTitle>
          </button>
          <SiteScopeNote href={href} />
        </div>
        <div className="flex shrink-0 items-center">
          <WidgetMenu widget={widget} source={source} displayName={displayName} neighbours={neighbours} />
          <WidgetRemoveButton removal={removal} widgetId={widget.id} className="size-11" />
        </div>
      </CardHeader>
      <CardContent className="max-sm:px-4 max-sm:pb-3">{children}</CardContent>
    </Card>
  )
}

function DashboardWidgetCard({
  widget,
  source,
  neighbours,
  removal,
}: {
  widget: DashboardWidget
  source: DashboardWidgetTableSource
  neighbours: WidgetNeighbours
  removal: WidgetRemoval
}) {
  const { t } = useInspectionTranslation('common')
  const { data, isLoading, error, refetch } = useWidgetRows(widget)
  const displayName = resolveDashboardWidgetDisplayName(widget, source, t)

  return (
    <WidgetCardFrame widget={widget} source={source} displayName={displayName} href={widget.href} neighbours={neighbours} removal={removal}>
      <WidgetCardBody widget={widget} source={source} state={{ data, isLoading, error, refetch }} />
    </WidgetCardFrame>
  )
}

function FinanceWidgetCard({
  widget,
  card,
  neighbours,
  removal,
}: {
  widget: DashboardWidget
  card: FinanceCard
  neighbours: WidgetNeighbours
  removal: WidgetRemoval
}) {
  const { t } = useInspectionTranslation('common')
  const displayName = resolveDashboardWidgetDisplayName(widget, undefined, t)
  return (
    <WidgetCardFrame widget={widget} displayName={displayName} href={card.href} neighbours={neighbours} removal={removal}>
      <FinanceCardBody card={card} />
    </WidgetCardFrame>
  )
}

/**
 * Pickerl widgets need `pickerl57a` or `huAu`; hidden is only stated once the capabilities are known. Finance
 * cards the member may not read are left out without a note.
 */
function useVisibleWidgets(widgets: DashboardWidget[], access: Access) {
  const sessionQuery = useAuthSession()
  const session = sessionQuery.data
  const capabilities = selectEffectiveCapabilities(session)
  const shown = widgets.filter((widget) => widget.sourceKey !== PICKERL_DUE_SOURCE_KEY || hasInspectionDueList(capabilities))
  const hiddenCount = capabilities ? widgets.length - shown.length : 0
  const cards = new Map(shown.map((widget) => [widget.id, resolveFinanceCard(widget, access, session)]))
  const visibleWidgets = shown.filter((widget) => cards.get(widget.id) !== 'hidden')
  const accessPending = !access.ready && !access.failed && shown.some(isFinanceWidget)
  return { visibleWidgets, cards, hiddenCount, pending: sessionQuery.isPending || accessPending }
}

const DAY_TEMPLATE_KEYS = new Set(['workshopToday', 'workshopReady', 'workshopOverdue'])

/**
 * The day card follows the day widgets that lead the grid. Only the first places count: a dashboard stored with a day
 * widget further down would otherwise push the card off the first screen (AUT-2851).
 */
function withDayCard(widgets: DashboardWidget[], dayCard: ReactNode, cards: ReactNode[]): ReactNode[] {
  const leading = widgets.slice(0, DAY_TEMPLATE_KEYS.size)
  const slot = leading.reduce((after, widget, index) => (DAY_TEMPLATE_KEYS.has(widgetTemplateKey(widget) ?? '') ? index + 1 : after), 0)
  return [...cards.slice(0, slot), dayCard, ...cards.slice(slot)]
}

function HiddenWidgetsNote({ count }: { count: number }) {
  const { t } = useInspectionTranslation('common')
  if (count <= 0) return null
  return (
    <p className="mt-3 text-sm text-muted-foreground" data-testid="widgets-hidden-note">
      {t('dashboard.hiddenWidgets', { count })}
    </p>
  )
}

function EmptyWidgetsCard({ hiddenCount }: { hiddenCount: number }) {
  const { t } = useInspectionTranslation('common')
  return (
    <Card>
      <CardContent className="pt-6">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <p className="text-sm text-muted-foreground">{t('dashboard.emptyWidgets')}</p>
            <InfoHint label={t('dashboard.emptyWidgetsInfoAria')}>{t('dashboard.emptyWidgetsHint')}</InfoHint>
          </div>
        </div>
        <HiddenWidgetsNote count={hiddenCount} />
      </CardContent>
    </Card>
  )
}

export function DashboardWidgetsGrid({ sourcesByKey, dayCard }: DashboardWidgetsGridProps) {
  const { t } = useInspectionTranslation('common')
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['workshop'])
  const { widgets, addWidget, storageKey, isLoading, isError, reload, defaultsOffered, offerDefaults, employeeRole } = useDashboardWidgets()
  const access = useAccess()
  useRoleDefaultWidgets({ access, widgets, isLoading, isError, storageKey, addWidget, defaultsOffered, offerDefaults, employeeRole })
  const [pickerOpen, setPickerOpen] = useState(false)
  // Cmd+K "Widget hinzufügen" opens the picker through `?action=`.
  useActionParamOpen(ENTITY_ACTION_IDS.dashboardAddWidget, () => setPickerOpen(true))
  const { visibleWidgets, cards, hiddenCount, pending } = useVisibleWidgets(widgets, access)
  const removal = useWidgetRemoval(visibleWidgets, sourcesByKey)

  if (isLoading || pending) {
    return (
      <>
        {dayCard}
        <Card>
          <CardContent className="pt-6">
            <p role="status" className="text-sm text-muted-foreground">
              {t('dashboard.loadingWidgets')}
            </p>
          </CardContent>
        </Card>
      </>
    )
  }

  if (isError && widgets.length === 0) {
    return (
      <>
        {dayCard}
        <Card>
          <CardContent className="pt-6">
            <DashboardCardError showPlaceholder={false} message={t('dashboard.widgetsLoadFailed')} onRetry={() => reload?.()} />
          </CardContent>
        </Card>
      </>
    )
  }

  // The default widget titles live in the lazy workshop bundle.
  if (bundleStatus !== 'ready') return <>{dayCard}</>

  // The picker keeps its place in the tree when the first widget replaces the empty state: it has to finish adding.
  return (
    <div className="space-y-3 max-sm:space-y-2">
      <DashboardWidgetsToolbar access={access} onAdd={() => setPickerOpen(true)} />
      {visibleWidgets.length === 0 ? (
        <>
          {dayCard}
          <EmptyWidgetsCard hiddenCount={hiddenCount} />
        </>
      ) : (
        <>
          <div className="grid gap-4 max-sm:gap-2 md:grid-cols-2 xl:grid-cols-3 dashboard-widgets-grid">
            {withDayCard(visibleWidgets, dayCard, visibleWidgets.map((widget, index) => {
              const source = sourcesByKey[widget.sourceKey]
              const neighbours = { previousId: visibleWidgets[index - 1]?.id, nextId: visibleWidgets[index + 1]?.id }
              const card = cards.get(widget.id)
              if (card && card !== 'hidden') {
                return <FinanceWidgetCard key={widget.id} widget={widget} card={card} neighbours={neighbours} removal={removal} />
              }
              const displayName = source ? resolveDashboardWidgetDisplayName(widget, source, t) : widget.name
              if (!source) {
                return (
                  <Card key={widget.id}>
                    <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
                      <CardTitle className="text-base font-semibold">{displayName}</CardTitle>
                      <WidgetRemoveButton removal={removal} widgetId={widget.id} />
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm text-muted-foreground">{t('dashboard.sourceUnavailable')}</p>
                    </CardContent>
                  </Card>
                )
              }
              return (
                <DashboardWidgetCard
                  key={widget.id}
                  widget={widget}
                  source={source}
                  neighbours={neighbours}
                  removal={removal}
                />
              )
            }))}
          </div>
          <HiddenWidgetsNote count={hiddenCount} />
        </>
      )}
      <AddWidgetSourceDialog open={pickerOpen} onOpenChange={setPickerOpen} />
    </div>
  )
}
