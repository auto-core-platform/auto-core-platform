import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { can, type Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { createCustomerPageActions, createPickerlExportAction, createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { useDueTyreSets } from '@/api/tyre-storage'
import { createAutosignPageActions } from '@/features/actions/autosign-connection-actions'
import { createAutosignPrivacyPageActions } from '@/features/actions/autosign-privacy-actions'
import { useCanToggleDashboardCards } from '@/components/dashboard/use-fixed-dashboard-cards'
import { createEInvoiceActivationAction } from '@/features/actions/e-invoice-actions'
import { createFinancePeriodUnlockAction } from '@/features/actions/finance-period-unlock-actions'
import { createDashboardAddWidgetAction, createDashboardResetWidgetsAction, createDashboardToggleCardsAction } from '@/features/actions/dashboard-actions'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from '@/features/actions/entity-action'
import { areHrLeavePageActionsHidden, createHrEmployeeActions, createHrLeavePageActions, createHrMonthExportActions } from '@/features/actions/hr-actions'
import { createInvoiceListActions } from '@/features/actions/invoice-actions'
import { createCreditNoteListActions } from '@/features/actions/credit-note-row-actions'
import { createPurchaseOrderListActions, createVendorListActions, PURCHASE_ORDER_OVERDUE_HREF } from '@/features/actions/purchasing-vendor-actions'
import { createLegacyOpenItemsCloseAction, createLegacyOpenItemsExportAction } from '@/features/actions/legacy-open-item-actions'
import {
  createAccountingAllocationBackfillAction,
  createAccountingExportCreateAction,
  createAccountingExportReadinessEmptyActions,
} from '@/features/actions/accounting-export-readiness-actions'
import { createWorkshopKpiExportActions } from '@/features/actions/workshop-kpi-actions'
import { createReceivablesExportAction } from '@/features/actions/receivables-actions'
import { createDunningActions } from '@/features/actions/dunning-actions'
import { createRecapitulativeStatementExportAction } from '@/features/actions/recapitulative-statement-actions'
import { createInventoryValueExportAction } from '@/features/actions/inventory-value-actions'
import { createPaymentJournalExportAction } from '@/features/actions/payment-journal-actions'
import { createInventoryCountCreateAction } from '@/features/actions/inventory-count-actions'
import { createStockTransferCreateAction } from '@/features/actions/stock-transfer-actions'
import { createTyreStorageListActions } from '@/features/actions/tyre-set-row-actions'
import { createWorkshopScanLabelAction } from '@/features/actions/workshop-command-actions'
import { openTyreLabelScanner } from '@/features/tyre-qr/tyre-label-scan-store'
import { useTyreQrScanEnabled } from '@/features/tyre-qr/use-tyre-qr-scan-enabled'
import { createVehicleOrderListActions } from '@/features/actions/vehicle-order-actions'
import { createVehiclePurchaseActions, createVehicleSaleActions, createVehicleStockListActions } from '@/features/actions/vehicle-stock-actions'
import { listVehicleStockReportsActions, vehicleStockReportsBucketActionId } from '@/features/actions/vehicle-stock-reports-actions'
import { useVehicleStockReportsPaletteRecord } from '@/features/actions/vehicle-stock-reports-palette-state'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { filterPaletteContextActions, mapRegistryActionsToPalette, type PaletteContextAction, type PaletteContextActionSection } from './global-search-context-actions'

import { useBlockedRecordActions, useCurrentRecordActions, useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import { getPaletteDataTableRowId } from '@/features/shortcuts/shortcut-guard'
import { buildPaletteContextSection } from './build-palette-context-section'
import { intakePrefillForRecord } from './global-search-context-actions'
import { parseGlobalSearchRecordRef } from './global-search-record-route'
import { parseSearchInput } from './global-search-types'
import { useGlobalSearchRecordData } from './use-global-search-record-data'
import { usePaletteContextRunContexts } from './use-palette-context-run-contexts'
import { usePaletteContextTranslations } from './use-palette-context-translations'

type PageActionsCtx = {
  location: ReturnType<typeof useLocation>
  navigate: ReturnType<typeof useNavigate>
  access: Access
  translations: ReturnType<typeof usePaletteContextTranslations>
  inventoryT: ReturnType<typeof useTranslation<'inventory'>>['t']
  reportsT: ReturnType<typeof useTranslation<'reports'>>['t']
  settingsT: ReturnType<typeof useTranslation<'settings'>>['t']
  commonT: ReturnType<typeof useTranslation<'common'>>['t']
  dueCount: number
  canToggleDashboardCards: boolean
  reportsRecord: ReturnType<typeof useVehicleStockReportsPaletteRecord>
  /** Global (any page) palette actions, listed before the page's own. */
  scanItems: PaletteContextAction[]
}

type PaletteItems = PaletteContextAction[]

function openDialog(c: PageActionsCtx, actionId: string) {
  c.navigate(buildActionDialogHref(c.location.pathname, actionId, c.location.search), { replace: true })
}

function mapNavigateActions<TRecord extends object>(
  c: PageActionsCtx,
  actions: EntityActionDefinition<TRecord, { navigate: PageActionsCtx['navigate']; location: PageActionsCtx['location'] }>[],
  record: TRecord,
) {
  return mapRegistryActionsToPalette(actions, c.access, record, { navigate: c.navigate, location: c.location }, () => '')
}

function vehicleSaleNewActions(c: PageActionsCtx): PaletteItems {
  const { back } = createVehicleSaleActions(c.translations.vehicleStock)
  const vehicleId = new URLSearchParams(c.location.search).get('vehicleId') ?? ''
  return mapRegistryActionsToPalette(
    [back],
    c.access,
    { id: '', vehicleId, isDraft: true, isCancelled: false, isFinalizing: false, isDownloading: false, isSaving: false },
    { navigate: c.navigate, onDownload: () => undefined, onFinalize: () => undefined },
    () => '',
  )
}

/** Report actions need the page's live state, so the palette opens the page with `?action=<id>` and the page runs them. */
function vehicleStockReportsActions(c: PageActionsCtx): PaletteItems {
  const open = (id: string) => () => openDialog(c, id)
  return mapRegistryActionsToPalette(
    listVehicleStockReportsActions(c.translations.vehicleStock),
    c.access,
    c.reportsRecord,
    {
      navigate: c.navigate,
      exportCsv: open(ENTITY_ACTION_IDS.vehicleStockReportsExportCsv),
      exportVatCorrections: open(ENTITY_ACTION_IDS.vehicleStockReportsVatCorrections),
      changeTab: (tab) => openDialog(c, tab === 'age' ? ENTITY_ACTION_IDS.vehicleStockReportsShowAge : ENTITY_ACTION_IDS.vehicleStockReportsShowMargin),
      setBucket: (bucket) => openDialog(c, vehicleStockReportsBucketActionId(bucket)),
      resetFilters: open(ENTITY_ACTION_IDS.vehicleStockReportsResetFilters),
      changePage: (delta) => openDialog(c, delta < 0 ? ENTITY_ACTION_IDS.vehicleStockReportsPreviousPage : ENTITY_ACTION_IDS.vehicleStockReportsNextPage),
    },
    () => '',
  )
}

/** The exports live in the month view, so the palette switches to it and the view runs them. */
function hrClockActions(c: PageActionsCtx): PaletteItems {
  const search = new URLSearchParams(c.location.search)
  search.set('view', 'month')
  const open = (id: string) => () => c.navigate(buildActionDialogHref(c.location.pathname, id, search.toString()), { replace: true })
  const actions = createHrMonthExportActions(c.translations.hr)
  return mapRegistryActionsToPalette(
    Object.values(actions),
    c.access,
    { hasRecords: true },
    { exportDays: open(actions.days.id), exportTotals: open(actions.totals.id) },
    () => '',
  )
}

function tyreStorageActions(c: PageActionsCtx): PaletteItems {
  const actions = createTyreStorageListActions(c.inventoryT, c.dueCount)
  return mapRegistryActionsToPalette(actions, c.access, { dueCount: c.dueCount }, {
    exportDueCsv: () => openDialog(c, ENTITY_ACTION_IDS.tyreSetExportDueCsv),
    openCreate: () => openDialog(c, ENTITY_ACTION_IDS.tyreSetCreate),
    setViewMode: (mode) => {
      openDialog(c, mode === 'due' ? ENTITY_ACTION_IDS.tyreSetShowDue : ENTITY_ACTION_IDS.tyreSetShowAll)
    },
  }, () => '')
}

const PAGE_ACTION_BUILDERS: Record<string, (c: PageActionsCtx) => PaletteItems> = {
  [APP_ROUTE_PATHS.dashboard]: (c) => {
    const add = createDashboardAddWidgetAction(c.translations.workshop)
    const cards = createDashboardToggleCardsAction(c.translations.workshop, c.canToggleDashboardCards)
    const reset = createDashboardResetWidgetsAction(c.translations.workshop)
    return mapRegistryActionsToPalette(
      [add, cards, reset],
      c.access,
      {},
      {
        openSourcePicker: () => openDialog(c, add.id),
        openCardsMenu: () => openDialog(c, cards.id),
        openResetConfirm: () => openDialog(c, reset.id),
      },
      () => '',
    )
  },
  '/settings/autosign': (c) => {
    const [create] = createAutosignPageActions(c.settingsT)
    const [upload] = createAutosignPrivacyPageActions(c.settingsT)
    return mapRegistryActionsToPalette(
      [create, upload],
      c.access,
      {},
      { openCreate: () => openDialog(c, create.id), openUpload: () => openDialog(c, upload.id) },
      () => '',
    )
  },
  [`${APP_ROUTE_PATHS.settings}/finance`]: (c) => {
    const action = createFinancePeriodUnlockAction(c.settingsT)
    const eInvoice = createEInvoiceActivationAction(c.commonT)
    return [
      ...mapRegistryActionsToPalette([action], c.access, {}, { openUnlock: () => openDialog(c, action.id) }, () => ''),
      ...mapRegistryActionsToPalette([eInvoice], c.access, {}, { openActivation: () => openDialog(c, eInvoice.id) }, () => ''),
    ]
  },
  [APP_ROUTE_PATHS.receivables]: (c) => {
    const action = createReceivablesExportAction(c.translations.finance)
    return mapRegistryActionsToPalette([action], c.access, { hasItems: true }, { exportCsv: () => openDialog(c, action.id) }, () => '')
  },
  [APP_ROUTE_PATHS.dunning]: (c) => {
    const { createProposal } = createDunningActions(c.translations.finance)
    return mapRegistryActionsToPalette(
      [createProposal],
      c.access,
      {},
      { createProposal: () => openDialog(c, createProposal.id) },
      () => '',
    )
  },
  [APP_ROUTE_PATHS.recapitulativeStatement]: (c) => {
    const action = createRecapitulativeStatementExportAction(c.translations.finance)
    return mapRegistryActionsToPalette([action], c.access, { hasItems: true }, { exportCsv: () => openDialog(c, action.id) }, () => '')
  },
  [APP_ROUTE_PATHS.paymentJournal]: (c) => {
    const action = createPaymentJournalExportAction(c.translations.finance)
    return mapRegistryActionsToPalette([action], c.access, { hasItems: true }, { exportCsv: () => openDialog(c, action.id) }, () => '')
  },
  [APP_ROUTE_PATHS.inventoryValue]: (c) => {
    const action = createInventoryValueExportAction(c.inventoryT)
    return mapRegistryActionsToPalette([action], c.access, { hasRows: true }, { exportCsv: () => openDialog(c, action.id) }, () => '')
  },
  [APP_ROUTE_PATHS.workshopKpiReports]: (c) => {
    const { exportWork, exportStock } = createWorkshopKpiExportActions(c.reportsT)
    return mapRegistryActionsToPalette(
      [exportWork, exportStock],
      c.access,
      { hasReport: true },
      { exportWork: () => openDialog(c, exportWork.id), exportStock: () => openDialog(c, exportStock.id) },
      () => '',
    )
  },
  [APP_ROUTE_PATHS.accountingExportReadiness]: (c) => {
    const actions = createAccountingExportReadinessEmptyActions(c.translations.finance)
    const create = createAccountingExportCreateAction(c.translations.finance)
    const backfill = createAccountingAllocationBackfillAction(c.translations.finance)
    return mapRegistryActionsToPalette(
      [create, actions.currentMonth, actions.resetFilters, backfill],
      c.access,
      { exportable: true },
      {
        createExport: () => openDialog(c, create.id),
        showCurrentMonth: () => openDialog(c, actions.currentMonth.id),
        resetFilters: () => openDialog(c, actions.resetFilters.id),
        openBackfill: () => openDialog(c, backfill.id),
      },
      () => '',
    )
  },
  [APP_ROUTE_PATHS.legacyOpenItems]: (c) => {
    const action = createLegacyOpenItemsExportAction(c.translations.finance)
    const close = createLegacyOpenItemsCloseAction(c.translations.finance)
    return [
      ...mapRegistryActionsToPalette([action], c.access, { hasItems: true }, { exportCsv: () => openDialog(c, action.id) }, () => ''),
      ...mapRegistryActionsToPalette([close], c.access, { hasStock: true }, { openClose: () => openDialog(c, close.id) }, () => ''),
    ]
  },
  [APP_ROUTE_PATHS.vehiclePickerlDue]: (c) => {
    const action = createPickerlExportAction(c.translations.vehicles)
    return mapRegistryActionsToPalette([action], c.access, {}, { exportCsv: async () => openDialog(c, action.id) }, () => '')
  },
  [APP_ROUTE_PATHS.hrClock]: hrClockActions,
  [APP_ROUTE_PATHS.hrEmployees]: (c) => mapNavigateActions(c, [createHrEmployeeActions(c.translations.hr).create], {}),
  [APP_ROUTE_PATHS.hrLeave]: (c) =>
    areHrLeavePageActionsHidden() ? [] : mapNavigateActions(c, Object.values(createHrLeavePageActions(c.translations.hr)), {}),
  [APP_ROUTE_PATHS.vehicleStock]: (c) =>
    mapRegistryActionsToPalette(Object.values(createVehicleStockListActions(c.translations.vehicleStock)), c.access, {}, { navigate: c.navigate }, () => ''),
  [APP_ROUTE_PATHS.vehicleOrders]: (c) =>
    mapNavigateActions(c, [createVehicleOrderListActions(c.translations.vehicleStock).create], {}),
  [APP_ROUTE_PATHS.vehicleStockPurchaseNew]: (c) =>
    mapRegistryActionsToPalette(
      [createVehiclePurchaseActions(c.translations.vehicleStock).back],
      c.access,
      { id: '', isDraft: true },
      { navigate: c.navigate, receive: () => undefined },
      () => '',
    ),
  [APP_ROUTE_PATHS.vehicleStockReports]: vehicleStockReportsActions,
  [APP_ROUTE_PATHS.vehicleStockSaleNew]: vehicleSaleNewActions,
  [APP_ROUTE_PATHS.purchaseOrders]: (c) => {
    const actions = createPurchaseOrderListActions(c.translations.finance)
    return mapRegistryActionsToPalette(
      [actions.create, actions.receiveWithoutOrder, actions.filterOverdue],
      c.access,
      {},
      { navigate: c.navigate, onFilterOverdue: () => c.navigate(PURCHASE_ORDER_OVERDUE_HREF) },
      () => '',
    )
  },
  [APP_ROUTE_PATHS.vendors]: (c) => {
    const action = createVendorListActions(c.translations.finance).create
    return mapRegistryActionsToPalette([action], c.access, {}, { onOpenCreate: () => openDialog(c, action.id) }, () => '')
  },
  [APP_ROUTE_PATHS.creditNotes]: (c) => {
    const action = createCreditNoteListActions(c.translations.finance).create
    return mapRegistryActionsToPalette([action], c.access, {}, { onOpenCreate: () => openDialog(c, action.id) }, () => '')
  },
  [APP_ROUTE_PATHS.salesInvoices]: (c) => {
    const { createFromOrder, createFree } = createInvoiceListActions(c.translations.sales)
    return [
      ...mapRegistryActionsToPalette([createFromOrder], c.access, {}, { onOpenPicker: () => openDialog(c, createFromOrder.id) }, () => ''),
      ...mapRegistryActionsToPalette([createFree], c.access, {}, { onOpenFree: () => openDialog(c, createFree.id) }, () => ''),
    ]
  },
  [APP_ROUTE_PATHS.inventoryCounts]: (c) => {
    const action = createInventoryCountCreateAction(c.inventoryT)
    return mapRegistryActionsToPalette([action], c.access, { id: '' }, { openCreate: () => openDialog(c, action.id) }, () => '')
  },
  [APP_ROUTE_PATHS.stockTransfers]: (c) => {
    const action = createStockTransferCreateAction(c.inventoryT)
    return mapRegistryActionsToPalette([action], c.access, { id: '' }, { openCreate: () => openDialog(c, action.id) }, () => '')
  },
  [APP_ROUTE_PATHS.tyreStorage]: tyreStorageActions,
  [APP_ROUTE_PATHS.customers]: (c) =>
    mapNavigateActions(c, [createCustomerPageActions(c.translations.customers).create], { id: '' }),
  [APP_ROUTE_PATHS.vehicles]: (c) =>
    mapNavigateActions(c, [createVehiclePageActions(c.translations.vehicles).create], { id: '' }),
}

function listPageActions(ctx: PageActionsCtx): PaletteItems {
  return [...ctx.scanItems, ...(PAGE_ACTION_BUILDERS[ctx.location.pathname]?.(ctx) ?? [])]
}

function usePaletteRecordRef(open: boolean, pathname: string) {
  // Capture the active row before the dialog takes focus.
  const rowId = useMemo(() => (open ? getPaletteDataTableRowId(pathname) : null), [open, pathname])
  return useMemo(() => parseGlobalSearchRecordRef(pathname, rowId), [pathname, rowId])
}

function combinePageAndRecordActions(
  heading: string,
  pageItems: PaletteContextActionSection['items'],
  recordSection: PaletteContextActionSection | null,
) {
  if (pageItems.length === 0) return recordSection
  return { heading, items: [...pageItems, ...(recordSection?.items ?? [])] }
}

function idOfEntity(ref: ReturnType<typeof usePaletteRecordRef>, entity: string) {
  return ref?.entity === entity ? ref.id : ''
}

function readableRecordRef(ref: ReturnType<typeof usePaletteRecordRef>, access: Access) {
  return ref?.entity === 'workshop_order' && !can(access, 'workshop.order.read') ? null : ref
}

function usePaletteRecordActions(
  ref: ReturnType<typeof usePaletteRecordRef>,
  access: Access,
  enabled: boolean,
  query: string,
  translations: ReturnType<typeof usePaletteContextTranslations>,
  inspectionEnabled: boolean,
) {
  const runContexts = usePaletteContextRunContexts(translations, idOfEntity(ref, 'vehicle'), idOfEntity(ref, 'customer'))
  const recordData = useGlobalSearchRecordData(
    readableRecordRef(ref, access),
    enabled,
    access,
    inspectionEnabled,
  )
  const mountedActions = useCurrentRecordActions(ref)
  const blockedIds = useBlockedRecordActions(ref)
  const recordSection = enabled && ref
    ? buildPaletteContextSection(ref, access, query, recordData, translations, runContexts, mountedActions, blockedIds)
    : null
  return { recordData, recordSection }
}

/** "Scan tyre label" palette action; only with the tenant flag on. */
function useTyreLabelScanPaletteItems(
  access: Access,
  inventoryT: PageActionsCtx['inventoryT'],
): PaletteItems {
  const enabled = useTyreQrScanEnabled()
  return useMemo(
    () =>
      enabled
        ? mapRegistryActionsToPalette(
            [createWorkshopScanLabelAction(inventoryT)],
            access,
            {},
            { openScanner: () => openTyreLabelScanner() },
            () => '',
          )
        : [],
    [access, enabled, inventoryT],
  )
}

function usePalettePageItems(
  enabled: boolean,
  query: string,
  base: Omit<PageActionsCtx, 'scanItems' | 'reportsT' | 'settingsT' | 'commonT' | 'canToggleDashboardCards'>,
): PaletteItems {
  const scanItems = useTyreLabelScanPaletteItems(base.access, base.inventoryT)
  const { t: reportsT } = useTranslation('reports')
  const { t: settingsT } = useTranslation('settings')
  const { t: commonT } = useTranslation('common')
  const mountedItems = useMountedPageActions()
  const canToggleDashboardCards = useCanToggleDashboardCards()
  return enabled
    ? filterPaletteContextActions([...listPageActions({ ...base, scanItems, reportsT, settingsT, commonT, canToggleDashboardCards }), ...mountedItems], query)
    : []
}

export function useGlobalSearchPaletteContext(open: boolean, query: string) {
  const translations = usePaletteContextTranslations()
  const { t: inventoryT } = useTranslation('inventory')
  const session = useAuthSession().data
  const access = useAccess()
  const location = useLocation()
  const navigate = useNavigate()

  const onTyreList = location.pathname === APP_ROUTE_PATHS.tyreStorage
  const dueCount = useDueTyreSets(open && onTyreList && can(access, 'tyre.set.read')).data?.data.length ?? 0
  const reportsRecord = useVehicleStockReportsPaletteRecord()
  const recordRef = usePaletteRecordRef(open, location.pathname)
  const entityPrefixFilter = Boolean(parseSearchInput(query).types)
  const contextEnabled = open && !entityPrefixFilter
  const { recordData, recordSection } = usePaletteRecordActions(
    recordRef,
    access,
    contextEnabled,
    query,
    translations,
    selectEffectiveCapabilities(session)?.pickerl57a === true,
  )
  const pageItems = usePalettePageItems(contextEnabled, query, {
    location,
    navigate,
    access,
    translations,
    inventoryT,
    dueCount,
    reportsRecord,
  })
  const contextSection = combinePageAndRecordActions(
    translations.nav('globalSearch.contextActions.heading'),
    pageItems,
    recordSection,
  )

  const intakePrefill = intakePrefillForRecord(
    entityPrefixFilter ? null : recordRef,
    recordData.order,
    recordData.vehicle,
  )

  return {
    contextSection,
    intakePrefill,
    location,
    isLoadingContext: recordData.isLoadingContext,
  }
}
