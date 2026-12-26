import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import { prefetchMainListRoute } from '@/app/route-chunk-prefetch'
import type { NavAccessContext, NavGroup } from './nav-config'
import { AgentSupervisionNavBadge } from './AgentSupervisionNavBadge'
import { BookingRequestsNavBadge } from './BookingRequestsNavBadge'
import { StockTransferNavBadge } from './StockTransferNavBadge'
import { useSidebarGroupOpen } from './sidebar-state'

const LeavePendingNavBadge = lazy(() =>
  import('./LeavePendingNavBadge').then((m) => ({ default: m.LeavePendingNavBadge })),
)

const PartsDemandNavBadge = lazy(() =>
  import('./PartsDemandNavBadge').then((m) => ({ default: m.PartsDemandNavBadge })),
)

/**
 * Heading style of a group. The shadcn label colour is a 70% tint that falls below the 4.5:1 contrast
 * minimum on the light sidebar, so headings use the full foreground colour. Icon mode hides them.
 */
const navGroupLabelClass =
  'group/label flex h-8 max-sm:min-h-11 w-full items-center justify-between gap-2 rounded-md px-2 text-xs font-medium text-sidebar-foreground outline-hidden ring-sidebar-ring transition-colors hover:text-sidebar-accent-foreground focus-visible:ring-2 group-data-[collapsible=icon]:hidden'

/**
 * Open state of one group. In icon mode every entry stays reachable, so the group is shown open and its
 * heading is disabled. The group that holds the current page opens on its own.
 */
function useNavGroupState(groupId: string, hasActiveItem: boolean) {
  const { state, isMobile } = useSidebar()
  const [storedOpen, setStoredOpen] = useSidebarGroupOpen(groupId)
  const iconMode = state === 'collapsed' && !isMobile

  // Opening the group of the current page is stored like a user choice, so it stays open after a reload.
  useEffect(() => {
    if (hasActiveItem) {
      setStoredOpen(true)
    }
  }, [hasActiveItem, setStoredOpen])

  return { open: iconMode || storedOpen, disabled: iconMode, setOpen: setStoredOpen }
}

type NavGroupShellProps = {
  groupId: string
  label: string
  hasActiveItem: boolean
  children: ReactNode
}

/** A collapsible group of the sidebar. Its entries are passed as children. */
export function NavGroupShell({ groupId, label, hasActiveItem, children }: NavGroupShellProps) {
  const { open, disabled, setOpen } = useNavGroupState(groupId, hasActiveItem)

  return (
    <Collapsible asChild open={open} onOpenChange={setOpen} disabled={disabled}>
      <SidebarGroup>
        <CollapsibleTrigger disabled={disabled} className={navGroupLabelClass}>
          {label}
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 transition-transform group-data-[state=closed]/label:-rotate-90"
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarGroupContent>{children}</SidebarGroupContent>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  )
}

type SidebarNavItemProps = {
  to: string
  label: string
  badge?: ReactNode
  active: boolean
  icon: ReactNode
  /** Sits beside the link, for example a remove button. */
  action?: ReactNode
  onPrefetch?: () => void
}

/** A link in the sidebar. It marks the current page and closes the mobile sheet after a click. */
export function SidebarNavItem({ to, label, badge, active, icon, action, onPrefetch }: SidebarNavItemProps) {
  const { setOpenMobile } = useSidebar()

  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip={label} onClick={() => setOpenMobile(false)}>
        <Link
          to={to}
          aria-current={active ? 'page' : undefined}
          onPointerEnter={onPrefetch}
          onFocus={onPrefetch}
        >
          {icon}
          <span>{label}</span>
          {badge}
        </Link>
      </SidebarMenuButton>
      {action}
    </SidebarMenuItem>
  )
}

const TaskNoticeNavBadge = lazy(() =>
  import('./TaskNoticeNavBadge').then((m) => ({ default: m.TaskNoticeNavBadge })),
)

function navItemBadge(itemId: string, activeSiteId: string | null): ReactNode {
  if (itemId === 'stock-transfers' && activeSiteId) return <StockTransferNavBadge activeSiteId={activeSiteId} />
  if (itemId === 'agent-supervision') return <AgentSupervisionNavBadge />
  if (itemId === 'workshop-booking-requests') return <BookingRequestsNavBadge />
  if (itemId === 'parts-demand') {
    return (
      <Suspense fallback={null}>
        <PartsDemandNavBadge />
      </Suspense>
    )
  }
  if (itemId === 'dashboard') {
    return (
      <Suspense fallback={null}>
        <TaskNoticeNavBadge />
      </Suspense>
    )
  }
  if (itemId === 'hr') {
    return (
      <Suspense fallback={null}>
        <LeavePendingNavBadge />
      </Suspense>
    )
  }
  return undefined
}

type NavGroupMenuProps = {
  group: NavGroup
  accessContext?: NavAccessContext
  activeSiteId?: string | null
}

/** One group of the navigation, with a link for each visible entry. */
export function NavGroupMenu({ group, accessContext, activeSiteId = null }: NavGroupMenuProps) {
  const { t } = useTranslation('nav')
  const location = useLocation()
  const isItemActive = (item: NavGroup['items'][number]) => item.isActive(location.pathname, location.search)

  return (
    <NavGroupShell groupId={group.id} label={t(group.labelKey)} hasActiveItem={group.items.some(isItemActive)}>
      <SidebarMenu>
        {group.items.map((item) => {
          const Icon = item.icon
          return (
            <SidebarNavItem
              key={item.id}
              to={item.to}
              label={t(item.labelKey)}
              active={isItemActive(item)}
              icon={<Icon />}
              badge={navItemBadge(item.id, activeSiteId)}
              onPrefetch={accessContext ? () => prefetchMainListRoute(item.to, accessContext) : undefined}
            />
          )
        })}
      </SidebarMenu>
    </NavGroupShell>
  )
}
