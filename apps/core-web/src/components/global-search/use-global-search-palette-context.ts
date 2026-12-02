import { useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { createCustomerPageActions, createPickerlExportAction, createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { filterPaletteContextActions, mapRegistryActionsToPalette } from './global-search-context-actions'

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
  const action = location.pathname === APP_ROUTE_PATHS.customers
    ? createCustomerPageActions(translations.customers).create
    : location.pathname === APP_ROUTE_PATHS.vehicles
      ? createVehiclePageActions(translations.vehicles).create
      : null
  return action
    ? mapRegistryActionsToPalette([action], role, { id: '' }, { navigate, location }, () => '')
    : []
}

export function useGlobalSearchPaletteContext(open: boolean, query: string) {
  const translations = usePaletteContextTranslations()
  const session = useAuthSession().data
  const role = session?.activeRole
  const location = useLocation()
  const navigate = useNavigate()

  // Read as the palette opens, before the dialog takes the focus: the list row that had it is the record.
  const focusedListRowId = useMemo(() => (open ? getFocusedDataTableRowId() : null), [open])
  const recordRef = useMemo(
    () => parseGlobalSearchRecordRef(location.pathname, focusedListRowId),
    [focusedListRowId, location.pathname],
  )
  const runContexts = usePaletteContextRunContexts(
    recordRef?.entity === 'vehicle' ? recordRef.id : '',
    recordRef?.entity === 'customer' ? recordRef.id : '',
  )
  const entityPrefixFilter = Boolean(parseSearchInput(query).types)
  const enabled = open && Boolean(recordRef) && !entityPrefixFilter
  const recordData = useGlobalSearchRecordData(
    role === 'TECH' && recordRef?.entity === 'workshop_order' ? null : recordRef,
    enabled,
    role,
    selectEffectiveCapabilities(session)?.pickerl57a === true,
  )

  const recordSection = enabled && recordRef
    ? buildPaletteContextSection(recordRef, role, query, recordData, translations, runContexts)
    : null
  const pageItems = open && !entityPrefixFilter
    ? filterPaletteContextActions(
        listPageActions(location, navigate, role, translations),
        query,
      )
    : []
  const contextSection = pageItems.length
    ? { heading: translations.nav('globalSearch.contextActions.heading'), items: [...pageItems, ...recordSection?.items ?? []] }
    : recordSection

  const intakePrefill = useMemo(() => {
    if (!recordRef || entityPrefixFilter) return null
    return intakePrefillForRecord(recordRef, recordData.order, recordData.vehicle)
  }, [entityPrefixFilter, recordData.order, recordData.vehicle, recordRef])

  return {
    contextSection,
    intakePrefill,
    isLoadingContext: recordData.isLoadingContext,
  }
}
