import { useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { createCustomerPageActions, createPickerlExportAction, createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { areHrLeavePageActionsHidden, createHrEmployeeActions, createHrLeavePageActions } from '@/features/actions/hr-actions'
import { createVehicleStockListActions } from '@/features/actions/vehicle-stock-actions'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { filterPaletteContextActions, mapRegistryActionsToPalette, type PaletteContextActionSection } from './global-search-context-actions'

import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import { getFocusedDataTableRowId } from '@/features/shortcuts/shortcut-guard'
import { buildPaletteContextSection } from './build-palette-context-section'
import { intakePrefillForRecord } from './global-search-context-actions'
import { parseGlobalSearchRecordRef } from './global-search-record-route'
import { parseSearchInput } from './global-search-types'
import { useGlobalSearchRecordData } from './use-global-search-record-data'
import { usePaletteContextRunContexts } from './use-palette-context-run-contexts'
import { usePaletteContextTranslations } from './use-palette-context-translations'

function listPageActions(
  location: ReturnType<typeof useLocation>,
  navigate: ReturnType<typeof useNavigate>,
  role: string | undefined,
  translations: ReturnType<typeof usePaletteContextTranslations>,
) {
  if (location.pathname === APP_ROUTE_PATHS.vehiclePickerlDue) {
    const action = createPickerlExportAction(translations.vehicles)
    return mapRegistryActionsToPalette([action], role, {}, {
      exportCsv: async () => {
        navigate(buildActionDialogHref(location.pathname, action.id, location.search), { replace: true })
      },
    }, () => '')
  }
  if (location.pathname === APP_ROUTE_PATHS.hrEmployees) {
    const { create } = createHrEmployeeActions(translations.hr)
    return mapRegistryActionsToPalette([create], role, {}, { navigate, location }, () => '')
  }
  if (location.pathname === APP_ROUTE_PATHS.hrLeave) {
    if (areHrLeavePageActionsHidden()) return []
    const actions = Object.values(createHrLeavePageActions(translations.hr))
    return mapRegistryActionsToPalette(actions, role, {}, { navigate, location }, () => '')
  }
  if (location.pathname === APP_ROUTE_PATHS.vehicleStock) {
    const actions = Object.values(createVehicleStockListActions(translations.vehicleStock))
    return mapRegistryActionsToPalette(actions, role, {}, { navigate }, () => '')
  }
  const action = location.pathname === APP_ROUTE_PATHS.customers
    ? createCustomerPageActions(translations.customers).create
    : location.pathname === APP_ROUTE_PATHS.vehicles
      ? createVehiclePageActions(translations.vehicles).create
      : null
  return action
    ? mapRegistryActionsToPalette([action], role, { id: '' }, { navigate, location }, () => '')
    : []
}

function usePaletteRecordRef(open: boolean, pathname: string) {
  // Capture the active row before the dialog takes focus.
  const rowId = useMemo(() => (open ? getFocusedDataTableRowId() : null), [open])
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

function usePaletteRecordActions(
  ref: ReturnType<typeof usePaletteRecordRef>,
  role: string | undefined,
  enabled: boolean,
  query: string,
  translations: ReturnType<typeof usePaletteContextTranslations>,
  inspectionEnabled: boolean,
) {
  const runContexts = usePaletteContextRunContexts(
    translations,
    ref?.entity === 'vehicle' ? ref.id : '',
    ref?.entity === 'customer' ? ref.id : '',
  )
  const recordData = useGlobalSearchRecordData(
    role === 'TECH' && ref?.entity === 'workshop_order' ? null : ref,
    enabled,
    role,
    inspectionEnabled,
  )
  const mountedActions = useCurrentRecordActions(ref)
  const recordSection = enabled && ref
    ? buildPaletteContextSection(ref, role, query, recordData, translations, runContexts, mountedActions)
    : null
  return { recordData, recordSection }
}

export function useGlobalSearchPaletteContext(open: boolean, query: string) {
  const translations = usePaletteContextTranslations()
  const session = useAuthSession().data
  const role = session?.activeRole
  const location = useLocation()
  const navigate = useNavigate()

  const recordRef = usePaletteRecordRef(open, location.pathname)
  const entityPrefixFilter = Boolean(parseSearchInput(query).types)
  const { recordData, recordSection } = usePaletteRecordActions(
    recordRef,
    role,
    open && !entityPrefixFilter,
    query,
    translations,
    selectEffectiveCapabilities(session)?.pickerl57a === true,
  )
  const pageItems = open && !entityPrefixFilter
    ? filterPaletteContextActions(
        listPageActions(location, navigate, role, translations),
        query,
      )
    : []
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
    isLoadingContext: recordData.isLoadingContext,
  }
}
