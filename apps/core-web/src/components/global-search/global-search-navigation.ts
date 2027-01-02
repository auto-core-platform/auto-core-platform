import { can, isMechanicProfile } from '@/access/access'
import { Warehouse, Bookmark, CalendarClock, CalendarDays, ChevronLeft, ChevronRight, Clock, PackageCheck, Printer, Copy, Pencil, Settings, Share2, Trash2, UserMinus } from 'lucide-react'
import { plannerDayListHref } from '@/features/workshop/planner/planner-day-list-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { canManageSharedSavedViews, canOpenTyrePrepareList } from '@/features/actions/action-role-predicates'
import { canEditSavedView } from '@/features/actions/saved-view-actions'
import { savedViewPath, type SavedView } from '@/features/saved-views/SavedViewsProvider'
import type { PaletteContextActionSection } from './global-search-context-actions'
import { i18n } from '@/lib/i18n'
import { canManageAttendanceRules } from '@/access/legacy-roles'
import { getVisibleNavGroups, type NavAccessContext } from '@/components/navigation/nav-config'
import { canReadTab, canSeeOnlineBookingTab, canSeeTyreSettingsTab, getSettingsSectionPath, getVisibleTabs, SETTINGS_SECTION_META, type SettingsTab } from '@/pages/settings-page-tabs'
import { filterQuickActionSections, type QuickAction, type QuickActionSection } from './global-search-quick-actions'
import { getGlobalSearchQuickActionSections } from './global-search-quick-actions-data'
import { parseSearchInput } from './global-search-types'
import type { WorkshopIntakePrefill } from './workshop-intake-prefill'

/** Settings pages the sidebar links itself keep their keywords, because getSettingsSection leaves them out. */
function sidebarSettingsKeywords(href: string): string | undefined {
  const tab = (Object.keys(SETTINGS_SECTION_META) as SettingsTab[]).find((candidate) => getSettingsSectionPath(candidate) === href)
  return tab ? i18n.t(`settings:${SETTINGS_SECTION_META[tab].keywordsKey}`) : undefined
}

/** Synonyms users say for a sidebar page, matched by the palette but not shown. */
function navItemKeywords(id: string): string | undefined {
  if (id === 'warranty-claims') return i18n.t('nav:navKeywords.warrantyClaims')
  if (id === 'open-campaigns') return i18n.t('nav:navKeywords.openCampaigns')
  if (id === 'vehicle-stock-reports') return i18n.t('nav:navKeywords.vehicleStockReports')
  if (id === 'inventory-counts') return i18n.t('nav:navKeywords.inventoryCounts')
  if (id === 'inventory-value') return i18n.t('nav:navKeywords.inventoryValue')
  if (id === 'parts-demand') return i18n.t('nav:navKeywords.partsDemand')
  if (id === 'workshop-pick') return i18n.t('nav:navKeywords.workshopPick')
  return undefined
}

/** Direct links to one view of a sidebar page (AUT-1730, AUT-4092): each is searched by its own name. */
function navItemDirectLinks(item: { id: string; to: string; icon: QuickAction['icon'] }, description: string): QuickAction[] {
  if (item.id === 'workshop-pick') {
    return [{
      href: `${item.to}?view=staged`,
      icon: item.icon,
      label: i18n.t('nav:navReportActions.stagedBoxes'),
      description,
      keywords: i18n.t('nav:navKeywords.stagedBoxes'),
    }]
  }
  if (item.id !== 'vehicle-stock-reports') return []
  return (['age', 'margin'] as const).map((tab) => ({
    href: `${item.to}?tab=${tab}`,
    icon: item.icon,
    label: i18n.t(`nav:navReportActions.${tab}`),
    description,
    keywords: i18n.t(`nav:navKeywords.${tab === 'age' ? 'vehicleStockReportAge' : 'vehicleStockReportMargin'}`),
  }))
}

/**
 * The time clock has no sidebar entry of its own, so the palette links it directly (AUT-3020). The month
 * evaluation (payroll) only exists for members who may read the month report, the working time limits only for
 * owners and admins who may read the team's attendance.
 */
function getTimeClockLinks({ access, tenantRole }: NavAccessContext): QuickAction[] {
  const canReadTeam = can(access, 'hr.attendance.read')
  const links: QuickAction[] = []
  if (canReadTeam || can(access, 'hr.self.clock.read')) {
    links.push({
      href: APP_ROUTE_PATHS.hrClock,
      icon: Clock,
      label: i18n.t('nav:routeTitles.hrClock'),
      description: i18n.t('nav:groups.administration'),
      keywords: i18n.t('nav:navKeywords.timeClock'),
    })
  }
  if (can(access, 'hr.attendance.report.read')) {
    links.push({
      href: `${APP_ROUTE_PATHS.hrClock}?view=month`,
      icon: CalendarClock,
      label: i18n.t('nav:navReportActions.timeClockMonth'),
      description: i18n.t('nav:routeTitles.hrClock'),
      keywords: i18n.t('nav:navKeywords.timeClockMonth'),
    })
  }
  if (canReadTeam && canManageAttendanceRules(tenantRole)) {
    links.push({
      href: `${APP_ROUTE_PATHS.hrClock}?view=rules`,
      icon: Settings,
      label: i18n.t('nav:navReportActions.timeClockRules'),
      description: i18n.t('nav:routeTitles.hrClock'),
      keywords: i18n.t('nav:navKeywords.timeClockRules'),
    })
  }
  return links
}

/** The sidebar section plus the direct links that only show once the user types. */
function withTypedLinks(navigation: QuickActionSection, context: NavAccessContext, query: string): QuickActionSection {
  if (!query) return navigation
  return { ...navigation, items: [...navigation.items, ...getTimeClockLinks(context)] }
}

/** Sidebar entries the user may see, with the sidebar's own permission filter. */
export function getNavigationSection(context: NavAccessContext): QuickActionSection {
  return {
    heading: i18n.t('nav:globalSearch.quickActions.navigate'),
    items: getVisibleNavGroups(context).flatMap((group) =>
      group.items.flatMap((item) => [
        {
          href: item.to,
          icon: item.icon,
          label: i18n.t(`nav:${item.labelKey}`),
          description: i18n.t(`nav:${group.labelKey}`),
          keywords: navItemKeywords(item.id) ?? sidebarSettingsKeywords(item.to),
        },
        ...navItemDirectLinks(item, i18n.t(`nav:${group.labelKey}`)),
      ]),
    ),
  }
}

/** One deep link per settings tab the role may open. Tabs the sidebar already links are left out. */
export function getSettingsSection(
  context: NavAccessContext,
  navigation: QuickActionSection,
  customFieldsEnabled = false,
  onlineBookingEnabled = false,
): QuickActionSection {
  // Same rule as the settings page: only members who manage the team see the admin-only tabs.
  const canManage = can(context.access, 'member.read')
  const linked = new Set(navigation.items.map((item) => item.href))

  return {
    heading: i18n.t('nav:modules.settings'),
    items: [
      ...getVisibleTabs(canManage, customFieldsEnabled, canSeeOnlineBookingTab(context.access, onlineBookingEnabled), canSeeTyreSettingsTab(context.access)).filter((tab) => canReadTab(context.access, tab)).map((tab) => ({
        href: getSettingsSectionPath(tab),
        icon: Settings,
        label: i18n.t(`settings:${SETTINGS_SECTION_META[tab].labelKey}`),
        description: i18n.t('nav:modules.settings'),
        keywords: i18n.t(`settings:${SETTINGS_SECTION_META[tab].keywordsKey}`),
      })),
      ...(can(context.access, 'labor.read')
        ? [
            {
              href: `${getSettingsSectionPath('labor')}#operations`,
              icon: Settings,
              label: i18n.t('settings:labor.workValues.title'),
              description: i18n.t('nav:modules.settings'),
            },
          ]
        : []),
      // Parts price groups and their import sit below the margin rules (AUT-4354).
      ...(canReadTab(context.access, 'margin-rules')
        ? [
            {
              href: `${getSettingsSectionPath('margin-rules')}#parts-price-groups`,
              icon: Settings,
              label: i18n.t('settings:partsPricing.title'),
              description: i18n.t('nav:modules.settings'),
              keywords: i18n.t('settings:partsPricing.keywords'),
            },
          ]
        : []),
      // Section inside the labor tab; owners and admins maintain price groups.
      ...(canManage
        ? [
            {
              href: `${getSettingsSectionPath('labor')}#price-groups`,
              icon: Settings,
              label: i18n.t('settings:labor.priceGroups.title'),
              description: i18n.t('nav:modules.settings'),
            },
            {
              href: `${getSettingsSectionPath('scanner')}#duplicate-writes`,
              icon: Settings,
              label: i18n.t('settings:scanner.duplicates.heading'),
              description: i18n.t('nav:modules.settings'),
            },
          ]
        : []),
    ].filter((item) => !linked.has(item.href)),
  }
}

/** The saved views whose list the role can reach through the sidebar, with that list's name. */
function reachableSavedViews(savedViews: readonly SavedView[], navigation: QuickActionSection) {
  const lists = new Map(navigation.items.map((item) => [savedViewPath(item.href), item.label]))
  return savedViews.flatMap((view) => {
    const list = lists.get(savedViewPath(view.href))
    return list ? [{ view, list }] : []
  })
}

/**
 * "Open view …" for the user's saved views. A view whose list the role cannot reach through the sidebar is left out,
 * and the entry opens the saved href itself, so Cmd/Ctrl+Enter opens it in a new tab like any other entry.
 */
export function getSavedViewsSection(savedViews: readonly SavedView[], navigation: QuickActionSection): QuickActionSection {
  return {
    heading: i18n.t('nav:globalSearch.savedViews.heading'),
    items: reachableSavedViews(savedViews, navigation).map(({ view, list }) => ({
      href: view.href,
      icon: Bookmark,
      label: i18n.t('nav:globalSearch.savedViews.open', { name: view.name }),
      description:
        view.visibility === 'TENANT'
          ? `${list} · ${i18n.t('common:savedViews.teamBadge')}`
          : list,
    })),
  }
}

export type SavedViewPaletteRun = (
  action: 'rename' | 'remove' | 'share' | 'unshare' | 'copy',
  view: SavedView,
) => void

/**
 * Manage actions for reachable saved views, gated by ownership and `views.shared.manage`.
 */
export function getSavedViewManageSection(
  context: NavAccessContext | null,
  query: string,
  savedViews: readonly SavedView[],
  run: SavedViewPaletteRun,
  isOfflineError = false,
): PaletteContextActionSection | null {
  if (isOfflineError || !query || !canOfferPaletteSections(context, query)) return null

  const lower = query.toLowerCase()
  const canShare = canManageSharedSavedViews(context.access)
  const items = reachableSavedViews(savedViews, getNavigationSection(context)).flatMap(({ view, list }) => {
    // Registry child segments are alphanumeric, so the view id loses its hyphens.
    const suffix = view.id.replace(/[^a-zA-Z0-9]/g, '')
    const editable = canEditSavedView(view, context.access)
    const actionsForView = []
    if (editable) {
      actionsForView.push({
        id: `${ENTITY_ACTION_IDS.savedViewRename}.${suffix}`,
        label: i18n.t('nav:globalSearch.savedViews.rename', { name: view.name }),
        icon: Pencil,
        description: list,
        onSelect: () => run('rename', view),
      })
      if (canShare) {
        actionsForView.push(
          view.visibility === 'PERSONAL'
            ? {
                id: `${ENTITY_ACTION_IDS.savedViewShare}.${suffix}`,
                label: i18n.t('nav:globalSearch.savedViews.share', { name: view.name }),
                icon: Share2,
                description: list,
                onSelect: () => run('share', view),
              }
            : {
                id: `${ENTITY_ACTION_IDS.savedViewUnshare}.${suffix}`,
                label: i18n.t('nav:globalSearch.savedViews.unshare', { name: view.name }),
                icon: UserMinus,
                description: list,
                onSelect: () => run('unshare', view),
              },
        )
      }
      actionsForView.push({
        id: `${ENTITY_ACTION_IDS.savedViewDelete}.${suffix}`,
        label: i18n.t('nav:globalSearch.savedViews.remove', { name: view.name }),
        icon: Trash2,
        description: list,
        destructive: true,
        onSelect: () => run('remove', view),
      })
    } else if (view.visibility === 'TENANT') {
      actionsForView.push({
        id: `${ENTITY_ACTION_IDS.savedViewCopy}.${suffix}`,
        label: i18n.t('nav:globalSearch.savedViews.copy', { name: view.name }),
        icon: Copy,
        description: list,
        onSelect: () => run('copy', view),
      })
    }
    return actionsForView.filter((item) =>
      [item.label, item.description].some((text) => text.toLowerCase().includes(lower)),
    )
  })
  return items.length > 0 ? { heading: i18n.t('nav:globalSearch.savedViews.manageHeading'), items } : null
}

/** Cmd+K entry "Reifen vorbereiten öffnen": only while the site setting is on and the member may read tyre sets. */
function getTyrePrepareSection(context: NavAccessContext, enabled: boolean): QuickActionSection[] {
  if (!enabled || !canOpenTyrePrepareList(context.access)) return []
  return [
    {
      heading: i18n.t('nav:globalSearch.quickActions.tyrePrepare.heading'),
      items: [
        {
          href: APP_ROUTE_PATHS.tyreStoragePrepare,
          icon: PackageCheck,
          label: i18n.t('nav:globalSearch.quickActions.tyrePrepare.label'),
          description: i18n.t('nav:globalSearch.quickActions.tyrePrepare.description'),
        },
      ],
    },
  ]
}

/** Cmd+K entries of the planner header (Heute, Zurück, Weiter): on the planner the link keeps `date` and `view`, so paging starts from the shown date. */
function getPlannerSection(plannerSearch: string, access: NavAccessContext['access']): QuickActionSection {
  const entry = (id: string, icon: QuickActionSection['items'][number]['icon'], label: string, description: string) => ({
    href: buildActionDialogHref(APP_ROUTE_PATHS.workshopPlanner, id, plannerSearch),
    icon,
    label,
    description,
  })
  const dayList = {
    href: plannerDayListHref(new URLSearchParams(plannerSearch).get('date')),
    icon: Printer,
    label: i18n.t('nav:globalSearch.quickActions.planner.dayList.label'),
    description: i18n.t('nav:globalSearch.quickActions.planner.dayList.description'),
  }
  return {
    heading: i18n.t('nav:globalSearch.quickActions.planner.heading'),
    items: [
      entry(ENTITY_ACTION_IDS.plannerToday, CalendarDays, i18n.t('nav:globalSearch.quickActions.planner.today.label'), i18n.t('nav:globalSearch.quickActions.planner.today.description')),
      entry(ENTITY_ACTION_IDS.plannerPrevious, ChevronLeft, i18n.t('nav:globalSearch.quickActions.planner.previous.label'), i18n.t('nav:globalSearch.quickActions.planner.previous.description')),
      entry(ENTITY_ACTION_IDS.plannerNext, ChevronRight, i18n.t('nav:globalSearch.quickActions.planner.next.label'), i18n.t('nav:globalSearch.quickActions.planner.next.description')),
      ...(can(access, 'workshop.planner.read') ? [dayList] : []),
    ],
  }
}

/** Cmd+K of the mechanic shell: the tyre storage search is the one page a technician can open from it (AUT-4182). */
function getMechanicTyreSections(context: NavAccessContext | null, query: string): QuickActionSection[] {
  if (!context || !isMechanicProfile(context.access) || !can(context.access, 'tyre.set.move')) return []
  if (parseSearchInput(query).types) return []
  const section: QuickActionSection = {
    heading: i18n.t('nav:globalSearch.quickActions.tyrePrepare.heading'),
    items: [
      {
        href: APP_ROUTE_PATHS.tyreStorage,
        icon: Warehouse,
        label: i18n.t('nav:globalSearch.quickActions.tyreSearch.label'),
        description: i18n.t('nav:globalSearch.quickActions.tyreSearch.description'),
      },
    ],
  }
  return filterQuickActionSections([section], query)
}

/** Mechanics (no workshop order read) cannot open any admin-shell page, and a prefix filter (`k:`, `fz:` ...) asks for entities only. */
function canOfferPaletteSections(context: NavAccessContext | null, query: string): context is NavAccessContext {
  return Boolean(context) && can(context?.access, 'workshop.order.read') && !parseSearchInput(query).types
}

/**
 * Everything the palette offers besides search results, narrowed to the query. Settings tabs only
 * show once the user types, and a prefix filter (`k:`, `fz:` ...) asks for entities only.
 */
export function getPaletteSections(
  context: NavAccessContext | null,
  query: string,
  intakePrefill?: WorkshopIntakePrefill | null,
  savedViews: readonly SavedView[] = [],
  customFieldsEnabled = false,
  onlineBookingEnabled = false,
  tyrePrepareListEnabled = false,
  currentLocation?: { pathname: string; search: string },
): QuickActionSection[] {
  if (!canOfferPaletteSections(context, query)) return getMechanicTyreSections(context, query)

  const navigation = getNavigationSection(context)
  const settings = query ? [getSettingsSection(context, navigation, customFieldsEnabled, onlineBookingEnabled)] : []
  // Saved views show once the user types, so an empty palette stays short.
  const savedViewsSection = getSavedViewsSection(query ? savedViews : [], navigation)
  return filterQuickActionSections(
    [withTypedLinks(navigation, context, query), ...getTyrePrepareSection(context, tyrePrepareListEnabled), ...(savedViewsSection.items.length > 0 ? [savedViewsSection] : []), ...(query ? [getPlannerSection(currentLocation?.pathname === APP_ROUTE_PATHS.workshopPlanner ? currentLocation.search : '', context.access)] : []), ...settings, ...getGlobalSearchQuickActionSections(intakePrefill, context.access, currentLocation?.pathname, currentLocation?.search)],
    query,
  )
}
