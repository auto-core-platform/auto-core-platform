import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { MessageSquareText } from 'lucide-react'

import type { Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { guardedNavigation } from '@/lib/navigation-guard'
import { executeEntityAction } from '@/features/actions/entity-action'
import { useSelectionPaletteSections } from '@/features/actions/selection-palette-store'
import { useSavedViewActions } from '@/features/saved-views/use-saved-view-actions'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import { classifyTyreLabelInput } from '@/features/tyre-qr/tyre-label'
import { openTyreLabelScanner } from '@/features/tyre-qr/tyre-label-scan-store'
import { CommandDialog, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { LocaleBundleLoadFailed, useLazyNamespaceBundleReady } from '@/lib/i18n'
import { PageLoader } from '@/components/ui/PageLoader'
import { canUseWorkshopCommand } from '@/features/actions/action-role-predicates'
import { WorkshopCommandPanel } from '@/features/workshop-command/WorkshopCommandPanel'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { prefetchMainListRoute, prefetchPermittedMainListRoutes } from '@/app/route-chunk-prefetch'

import { GLOBAL_SEARCH_LAZY_NAMESPACES } from './global-search-namespaces'
import { usePaletteCopy } from './use-palette-copy'
import { GlobalSearchContextActionGroup } from './GlobalSearchContextActionGroup'
import { QuickActionGroup } from './GlobalSearchResultGroups'
import { PrefixHelp, RecentItemsGroup, SearchResults } from './GlobalSearchResultGroupsView'
import {
  filterPaletteContextActions,
  type PaletteContextAction,
  type PaletteContextActionSection,
} from './global-search-context-actions'
import { TypeAheadSeedContext } from './type-ahead-seed'
import { useGlobalSearchPaletteContext } from './use-global-search-palette-context'
import { searchGroupsSignature, usePaletteSelection } from './use-palette-selection'
import { truncate } from './global-search-format'
import { getPaletteSections, getSavedViewManageSection } from './global-search-navigation'
import { recentItemsKey, useRecentItems, type RecentSearchItem } from './global-search-recent'

interface GlobalSearchDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Text typed before the palette input existed (lazy chunk and locale bundle still loading). */
  initialQuery?: string
  /** Called once the palette input has mounted with `initialQuery`. */
  onInitialQueryUsed?: () => void
}

type PaletteSubPage = {
  id: string
  heading: string
  items: PaletteContextAction[]
}

function isCommandEntryVisible(access: Access | undefined, query: string, isSubPage: boolean) {
  return canUseWorkshopCommand(access) && !query && !isSubPage
}

function useSessionSearchMeta(session: ReturnType<typeof useAuthSession>['data'], open: boolean) {
  const access = useAccess()
  if (!session) return { recentKey: null, roleInfo: null, activeSiteId: null, searchScope: null }
  const recentKey = recentItemsKey(session.userId, session.activeTenant.id)
  const activeSiteId = session.activeSiteId ?? null
  return {
    recentKey,
    roleInfo: {
      platformRole: session.platformRole ?? null,
      tenantRole: session.activeRole,
      access,
      capabilities: selectEffectiveCapabilities(session),
      bankReconciliationEnabled: Boolean(session.bankReconciliationEnabled),
      dunningEnabled: Boolean(session.dunningEnabled),
      counterCollectiveBillingEnabled: Boolean(session.counterCollectiveBillingEnabled),
      onlineBookingEnabled: Boolean(session.onlineBookingEnabled),
    },
    activeSiteId,
    searchScope: open ? JSON.stringify([recentKey, activeSiteId, access.permissionsVersion]) : null,
  }
}

function navigatePaletteHref(
  href: string,
  inNewTab: boolean,
  navigate: ReturnType<typeof useNavigate>,
) {
  if (inNewTab) {
    window.open(href, '_blank', 'noopener,noreferrer')
    return
  }
  guardedNavigation(() => navigate(href))
}

function handlePalettePaste(
  event: React.ClipboardEvent<HTMLInputElement>,
  openTyreLabel: (text: string) => boolean,
) {
  if (openTyreLabel(event.clipboardData.getData('text'))) event.preventDefault()
}

function handlePaletteInputKeyDown(
  event: React.KeyboardEvent<HTMLInputElement>,
  rawSearch: string,
  newTabRef: React.MutableRefObject<boolean>,
  popSubPage: () => boolean,
  openLabel: (text: string) => boolean,
  onSelectionKey: (event: React.KeyboardEvent) => void,
) {
  onSelectionKey(event)
  if (event.key === 'Enter') {
    // Keyboard-wedge scanners type the label text and press Enter.
    if (openLabel(rawSearch)) {
      event.preventDefault()
      return
    }
    newTabRef.current = event.metaKey || event.ctrlKey
    return
  }
  if (event.key === 'Backspace' && !rawSearch && popSubPage()) {
    event.preventDefault()
  }
}

type UsePaletteSubPagesArgs = {
  open: boolean
  query: string
  rootSection: PaletteContextActionSection | null
  defaultPlaceholder: string
  setSearch: (value: string) => void
  onOpenChange: (open: boolean) => void
}

function usePaletteSubPages({
  open,
  query,
  rootSection,
  defaultPlaceholder,
  setSearch,
  onOpenChange,
}: UsePaletteSubPagesArgs) {
  const [subPages, setSubPages] = React.useState<PaletteSubPage[]>([])

  React.useEffect(() => {
    if (!open) {
      setSearch('')
      setSubPages([])
    }
  }, [open, setSearch])

  const activeSubPage = subPages[subPages.length - 1]

  const popSubPage = () => {
    if (!activeSubPage) return false
    setSearch('')
    setSubPages((prev) => prev.slice(0, -1))
    return true
  }

  const runContextAction = (action: PaletteContextAction) => {
    if (action.disabled) return
    const children = action.children
    if (children?.length) {
      setSearch('')
      setSubPages((prev) => [...prev, { id: action.id, heading: action.label, items: children }])
      return
    }
    setSearch('')
    setSubPages([])
    onOpenChange(false)
    action.onSelect()
  }

  const handleEscapeKeyDown = (event: KeyboardEvent) => {
    if (popSubPage()) event.preventDefault()
  }

  const contextSection = activeSubPage
    ? { heading: activeSubPage.heading, items: filterPaletteContextActions(activeSubPage.items, query) }
    : rootSection
  const placeholder = activeSubPage ? activeSubPage.heading : defaultPlaceholder

  return {
    isSubPage: Boolean(activeSubPage),
    contextSection,
    placeholder,
    popSubPage,
    runContextAction,
    handleEscapeKeyDown,
  }
}

function CommandModeDialog({
  open,
  onOpenChange,
  onExit,
  onOpenOrders,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onExit: () => void
  onOpenOrders: () => void
}) {
  const { t } = useTranslation('workshop')
  const handleEscapeKeyDown = (event: KeyboardEvent) => {
    event.preventDefault()
    onExit()
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="overflow-hidden p-0 sm:max-w-2xl" onEscapeKeyDown={handleEscapeKeyDown}>
        <DialogHeader className="sr-only">
          <DialogTitle className="sr-only">{t('command.title')}</DialogTitle>
          <DialogDescription className="sr-only">{t('command.description')}</DialogDescription>
        </DialogHeader>
        <WorkshopCommandPanel onExit={onExit} onOpenOrders={onOpenOrders} />
      </DialogContent>
    </Dialog>
  )
}

function CommandEntryGroup({ onSelect }: { onSelect: () => void }) {
  const { t } = useTranslation('workshop')
  return (
    <CommandGroup>
      <CommandItem value="command:workshop" onSelect={onSelect}>
        <MessageSquareText
          aria-hidden="true"
          className="mr-2 h-4 w-4 shrink-0 text-muted-foreground"
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">{t('command.openAction')}</span>
          <span className="truncate text-xs text-muted-foreground">{t('command.openActionHint')}</span>
        </div>
      </CommandItem>
    </CommandGroup>
  )
}

/** The navigation, create and saved-view entries under the search results. */
function PaletteActionGroups({
  sections,
  manageSection,
  openHref,
  onPrefetch,
  runContextAction,
}: {
  sections: ReturnType<typeof getPaletteSections>
  manageSection: PaletteContextActionSection | null
  openHref: (href: string) => void
  onPrefetch?: (href: string) => void
  runContextAction: (action: PaletteContextAction) => void
}) {
  return (
    <>
      {sections.map((section) => (
        <QuickActionGroup key={section.heading} section={section} onSelect={openHref} onPrefetch={onPrefetch} />
      ))}
      {manageSection ? <GlobalSearchContextActionGroup section={manageSection} onSelect={runContextAction} /> : null}
    </>
  )
}

/** Search results once the user typed, the recent items and the prefix help before. */
function PaletteResultsOrRecent({
  query,
  searchResults,
  hasSections,
  activeSiteId,
  sites,
  recent,
  openItem,
  openHref,
}: {
  query: string
  searchResults: ReturnType<typeof useGlobalSearch>
  hasSections: boolean
  activeSiteId: string | null
  sites: NonNullable<ReturnType<typeof useMySites>['data']>
  recent: ReturnType<typeof useRecentItems>
  openItem: (item: RecentSearchItem) => void
  openHref: (href: string) => void
}) {
  if (!query) {
    return (
      <>
        <RecentItemsGroup items={recent.items} onSelect={openItem} onRemove={recent.remove} />
        <PrefixHelp />
      </>
    )
  }
  return (
    <SearchResults
      {...searchResults}
      hasSections={hasSections}
      activeSiteId={activeSiteId}
      sites={sites}
      query={truncate(query)}
      onSelect={openItem}
      onNavigate={openHref}
    />
  )
}

/** The actions of the selected rows (root page only) and of the current record or open sub page. */
function PaletteContextGroups({
  subPage,
  selectionSections,
}: {
  subPage: ReturnType<typeof usePaletteSubPages>
  selectionSections: PaletteContextActionSection[]
}) {
  return (
    <>
      {subPage.isSubPage
        ? null
        : selectionSections.map((section) => (
            <GlobalSearchContextActionGroup key={section.heading} section={section} onSelect={subPage.runContextAction} />
          ))}
      {subPage.contextSection ? (
        <GlobalSearchContextActionGroup section={subPage.contextSection} onSelect={subPage.runContextAction} />
      ) : null}
    </>
  )
}

function SearchPaletteBody({
  query,
  subPage,
  commandEntryVisible,
  searchResults,
  sections,
  savedViewManageSection,
  selectionSections,
  activeSiteId,
  sites,
  recent,
  openItem,
  openHref,
  onPrefetch,
  onOpenCommand,
}: {
  query: string
  subPage: ReturnType<typeof usePaletteSubPages>
  commandEntryVisible: boolean
  searchResults: ReturnType<typeof useGlobalSearch>
  sections: ReturnType<typeof getPaletteSections>
  savedViewManageSection: PaletteContextActionSection | null
  /** Actions for the rows selected in the list on screen (AUT-886). */
  selectionSections: PaletteContextActionSection[]
  activeSiteId: string | null
  sites: NonNullable<ReturnType<typeof useMySites>['data']>
  recent: ReturnType<typeof useRecentItems>
  openItem: (item: RecentSearchItem) => void
  openHref: (href: string) => void
  onPrefetch?: (href: string) => void
  onOpenCommand: () => void
}) {
  return (
    <>
      <PaletteContextGroups subPage={subPage} selectionSections={selectionSections} />
      {subPage.isSubPage ? null : (
        <>
          {commandEntryVisible ? <CommandEntryGroup onSelect={onOpenCommand} /> : null}
          <PaletteResultsOrRecent
            query={query}
            searchResults={searchResults}
            hasSections={sections.length > 0}
            activeSiteId={activeSiteId}
            sites={sites}
            recent={recent}
            openItem={openItem}
            openHref={openHref}
          />
          <PaletteActionGroups
            sections={sections}
            manageSection={savedViewManageSection}
            openHref={openHref}
            onPrefetch={onPrefetch}
            runContextAction={subPage.runContextAction}
          />
        </>
      )}
    </>
  )
}

function filterSelectionSection<T extends { items: PaletteContextAction[] }>(published: T | null, query: string) {
  if (!published) return null
  const items = filterPaletteContextActions(published.items, query)
  return items.length > 0 ? { ...published, items } : null
}

function SearchPalette({
  open,
  onOpenChange,
  onOpenCommand,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpenCommand: () => void
}) {
  const { t } = useTranslation(['nav', 'settings'])
  const copy = usePaletteCopy()
  const [search, setSearch] = React.useState(React.useContext(TypeAheadSeedContext))
  // Cmd/Ctrl+Enter or Cmd/Ctrl+click opens a new tab. cmdk's onSelect carries no event, so the modifier is read first.
  const newTabRef = React.useRef(false)
  const navigate = useNavigate()
  const authSession = useAuthSession().data
  const sessionMeta = useSessionSearchMeta(authSession, open)
  const sites = useMySites().data ?? []
  const searchResults = useGlobalSearch(search, sessionMeta.searchScope)
  const recent = useRecentItems(sessionMeta.recentKey, open)
  const { setListElement, ...selection } = usePaletteSelection(open, search, searchGroupsSignature(searchResults.groups))

  React.useEffect(() => {
    if (open && sessionMeta.roleInfo) {
      prefetchPermittedMainListRoutes(sessionMeta.roleInfo)
    }
  }, [open, sessionMeta.roleInfo])

  const query = search.trim()
  const paletteContext = useGlobalSearchPaletteContext(open, query)
  const subPage = usePaletteSubPages({
    open,
    query,
    rootSection: paletteContext.contextSection,
    defaultPlaceholder: copy.placeholder,
    setSearch,
    onOpenChange,
  })
  const selectionPublished = useSelectionPaletteSections()
  const selectionSections = selectionPublished.flatMap((section) => filterSelectionSection(section, query) ?? [])
  const savedViewActions = useSavedViewActions()
  const sections = getPaletteSections(
    sessionMeta.roleInfo,
    query,
    paletteContext.intakePrefill,
    savedViewActions.savedViews,
    Boolean(authSession?.customFieldsEnabled),
    Boolean(authSession?.onlineBookingEnabled),
    Boolean(authSession?.tyrePrepareListEnabled),
    paletteContext.location,
  )
  const savedViewManageSection = getSavedViewManageSection(
    sessionMeta.roleInfo,
    query,
    savedViewActions.savedViews,
    (action, view) => executeEntityAction(savedViewActions.actions[action], view, savedViewActions.context),
    savedViewActions.isOfflineError,
  )
  const commandEntryVisible = isCommandEntryVisible(sessionMeta.roleInfo?.access, query, subPage.isSubPage)

  const openHref = (href: string) => {
    const inNewTab = newTabRef.current
    newTabRef.current = false
    setSearch('')
    onOpenChange(false)
    navigatePaletteHref(href, inNewTab, navigate)
  }

  const openTyreLabel = (text: string) => {
    if (!authSession?.tyreQrScanEnabled || !classifyTyreLabelInput(text)) return false
    setSearch('')
    onOpenChange(false)
    openTyreLabelScanner(text.trim())
    return true
  }

  const openItem = (item: RecentSearchItem) => {
    recent.add(item)
    openHref(item.href)
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      onEscapeKeyDown={subPage.handleEscapeKeyDown}
      title={t('globalSearch.title')}
      shouldFilter={false}
      {...selection.commandProps}
    >
      <CommandInput
        aria-label={copy.inputLabel}
        placeholder={subPage.placeholder}
        value={search}
        onValueChange={setSearch}
        onPaste={(event) => handlePalettePaste(event, openTyreLabel)}
        onKeyDown={(event) =>
          handlePaletteInputKeyDown(event, search, newTabRef, subPage.popSubPage, openTyreLabel, selection.onKeyDown)
        }
      />
      <CommandList
        ref={setListElement}
        className="max-h-[420px] overflow-y-auto overflow-x-hidden px-1 pb-2"
        onClickCapture={(event) => {
          newTabRef.current = event.metaKey || event.ctrlKey
        }}
      >
        <SearchPaletteBody
          query={query}
          subPage={subPage}
          commandEntryVisible={commandEntryVisible}
          searchResults={searchResults}
          sections={sections}
          savedViewManageSection={savedViewManageSection}
          selectionSections={selectionSections}
          activeSiteId={sessionMeta.activeSiteId}
          sites={sites}
          recent={recent}
          openItem={openItem}
          openHref={openHref}
          onPrefetch={(href) => {
            if (sessionMeta.roleInfo) {
              prefetchMainListRoute(href, sessionMeta.roleInfo)
            }
          }}
          onOpenCommand={onOpenCommand}
        />
      </CommandList>
    </CommandDialog>
  )
}

function GlobalSearchDialogContent({ open, onOpenChange, onInitialQueryUsed }: GlobalSearchDialogProps) {
  const [commandMode, setCommandMode] = React.useState(false)
  React.useEffect(() => {
    onInitialQueryUsed?.()
  }, [onInitialQueryUsed])
  const navigate = useNavigate()

  React.useEffect(() => {
    if (!open) setCommandMode(false)
  }, [open])

  const openOrders = () => {
    setCommandMode(false)
    onOpenChange(false)
    guardedNavigation(() => navigate(APP_ROUTE_PATHS.workshopOrders))
  }

  if (commandMode) {
    return (
      <CommandModeDialog
        open={open}
        onOpenChange={onOpenChange}
        onExit={() => setCommandMode(false)}
        onOpenOrders={openOrders}
      />
    )
  }

  return (
    <SearchPalette
      open={open}
      onOpenChange={onOpenChange}
      onOpenCommand={() => setCommandMode(true)}
    />
  )
}

export function GlobalSearchDialog({ open, onOpenChange, initialQuery = '', onInitialQueryUsed }: GlobalSearchDialogProps) {
  const { status, retry } = useLazyNamespaceBundleReady(GLOBAL_SEARCH_LAZY_NAMESPACES)

  if (status !== 'ready') {
    return (
      <CommandDialog open={open} onOpenChange={onOpenChange} title="" description="">
        {open ? (
          status === 'failed' ? (
            <LocaleBundleLoadFailed onRetry={retry} className="py-8" />
          ) : (
            <PageLoader />
          )
        ) : null}
      </CommandDialog>
    )
  }

  return (
    <TypeAheadSeedContext.Provider value={initialQuery}>
      <GlobalSearchDialogContent
        open={open}
        onOpenChange={onOpenChange}
        onInitialQueryUsed={onInitialQueryUsed}
      />
    </TypeAheadSeedContext.Provider>
  )
}
