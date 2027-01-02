import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import type { components } from '@/api/generated/openapi'
import type { AuthSessionMembership, AuthSessionTenant } from '@/api/auth-session'
import { useAccess } from '@/access/use-access'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import type { MeSite } from '@/api/sites'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
} from '@/components/ui/sidebar'
import { AppSidebarFavorites } from './AppSidebarFavorites'
import { AppSidebarHeader } from './AppSidebarHeader'
import { NavGroupMenu } from './NavGroupMenu'
import { NavUser } from './NavUser'
import { TeamSwitcher } from './TeamSwitcher'
import { hasInspectionDueList } from '@/lib/i18n/inspection-wording'
import { getVisibleNavGroups, type NavAccessContext } from './nav-config'
import { useIdleMainListPrefetch } from '@/app/route-chunk-prefetch'

type AppSidebarProps = {
  userEmail: string | null
  platformRole: string | null
  activeTenant: AuthSessionTenant | null
  activeRole: components['schemas']['TenantMemberRole'] | null
  memberships: AuthSessionMembership[]
  activeSiteId: string | null
  sites: MeSite[]
  isLoadingSites: boolean
  isSwitchingTenant: boolean
  isSwitchingSite: boolean
  onOpenSearch: () => void
  onSwitchTenant: (tenantId: string) => void
  onSwitchSite: (siteId: string) => void
  onSignOut: () => void
}

type AppSidebarNavProps = {
  groups: ReturnType<typeof getVisibleNavGroups>
  accessContext: NavAccessContext
  showPickerl: boolean
  activeSiteId: string | null
  siteCount: number
}

// A transfer needs two sites: a single-site user has none, so the menu counter requests no list for them.
function AppSidebarNav({ groups, accessContext, showPickerl, activeSiteId, siteCount }: AppSidebarNavProps) {
  const { t } = useTranslation('nav')

  return (
    <nav aria-label={t('aria.mainNavigation')}>
      {groups.map((group, index) => (
        <Fragment key={group.id}>
          {index > 0 ? <SidebarSeparator /> : null}
          <NavGroupMenu group={group} accessContext={accessContext} activeSiteId={siteCount > 1 ? activeSiteId : null} />
        </Fragment>
      ))}
      <SidebarSeparator />
      <AppSidebarFavorites showPickerl={showPickerl} accessContext={accessContext} />
    </nav>
  )
}

function AppSidebarSearchItem({ onOpenSearch }: { onOpenSearch: () => void }) {
  const { t } = useTranslation('nav')
  const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent)

  return (
    <SidebarMenu className="px-2 pt-2">
      <SidebarMenuItem>
        <SidebarMenuButton
          tooltip={t('search.label')}
          aria-label={t('search.openAria')}
          onClick={onOpenSearch}
        >
          <Search aria-hidden="true" />
          <span>{t('search.label')}</span>
          <kbd className="ml-auto max-md:hidden pointer-coarse:hidden rounded border border-sidebar-border px-1.5 font-sans text-xs text-sidebar-foreground group-data-[collapsible=icon]:hidden">
            {isMac ? t('search.shortcutMac') : t('search.shortcut')}
          </kbd>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}

export function AppSidebar({
  userEmail,
  platformRole,
  activeTenant,
  activeRole,
  memberships,
  activeSiteId,
  sites,
  isLoadingSites,
  isSwitchingTenant,
  isSwitchingSite,
  onOpenSearch,
  onSwitchTenant,
  onSwitchSite,
  onSignOut,
}: AppSidebarProps) {
  const authSession = useAuthSession().data
  const access = useAccess()
  const capabilities = selectEffectiveCapabilities(authSession)
  const accessContext: NavAccessContext = {
    platformRole,
    access,
    capabilities,
    bankReconciliationEnabled: Boolean(authSession?.bankReconciliationEnabled),
    dunningEnabled: Boolean(authSession?.dunningEnabled),
    counterCollectiveBillingEnabled: Boolean(authSession?.counterCollectiveBillingEnabled),
    onlineBookingEnabled: Boolean(authSession?.onlineBookingEnabled),
  }
  const groups = getVisibleNavGroups(accessContext)
  const { isMobile } = useSidebar()

  useIdleMainListPrefetch(accessContext)

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <AppSidebarHeader />
        <TeamSwitcher
          activeTenant={activeTenant}
          activeRole={activeRole}
          memberships={memberships}
          onSwitchTenant={onSwitchTenant}
          isSwitchingTenant={isSwitchingTenant}
          activeSiteId={activeSiteId}
          sites={sites}
          isLoadingSites={isLoadingSites}
          onSwitchSite={onSwitchSite}
          isSwitchingSite={isSwitchingSite}
        />
      </SidebarHeader>

      {/*
        shadcn hides the overflow in icon mode, but icon mode lists every entry too, so the list scrolls there.
        The thin scrollbar keeps that scroll visible on desktop, where the list is longer than the window.
      */}
      <SidebarContent className="group-data-[collapsible=icon]:overflow-auto [scrollbar-width:thin]">
        <AppSidebarSearchItem onOpenSearch={onOpenSearch} />

        <AppSidebarNav
          groups={groups}
          accessContext={accessContext}
          showPickerl={hasInspectionDueList(capabilities)}
          activeSiteId={activeSiteId}
          siteCount={sites.length}
        />
      </SidebarContent>

      <SidebarFooter>
        <NavUser userEmail={userEmail} onSignOut={onSignOut} />
      </SidebarFooter>

      {/* The rail toggles the desktop sidebar only. The mobile sheet closes from its header. */}
      {!isMobile && <SidebarRail />}
    </Sidebar>
  )
}
