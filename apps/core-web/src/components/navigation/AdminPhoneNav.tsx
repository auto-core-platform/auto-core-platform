import { useState } from 'react'
import { Menu, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import { prefetchMainListRoute } from '@/app/route-chunk-prefetch'
import { useSidebar } from '@/components/ui/sidebar'
import { getGlobalSearchQuickActionSections } from '@/components/global-search/global-search-quick-actions-data'
import { PhoneBottomNav } from './PhoneBottomNav'
import { PhoneCreateSheet } from './PhoneCreateSheet'
import { getPhoneNavDestinations } from './phone-nav-config'

type AdminPhoneNavProps = {
  platformRole: string | null
  onOpenSearch: () => void
}

/** Permission-based bottom bar of the admin shell. "More" opens the full sidebar sheet, "Search" the Cmd+K palette. */
export function AdminPhoneNav({ platformRole, onOpenSearch }: AdminPhoneNavProps) {
  const { t } = useTranslation('nav')
  const { pathname, search } = useLocation()
  const { setOpenMobile } = useSidebar()
  const [createOpen, setCreateOpen] = useState(false)
  const access = useAccess()
  const canCreate = getGlobalSearchQuickActionSections(null, access).some((section) => section.items.length > 0)
  const destinations = getPhoneNavDestinations({ platformRole, access })

  return (
    <>
      <PhoneBottomNav
        start={destinations.map((item) => ({
          id: item.id,
          label: t(item.phoneLabelKey),
          icon: item.icon,
          to: item.to,
          active: item.isActive(pathname, search),
          onPrefetch: () => prefetchMainListRoute(item.to, { platformRole, access }),
        }))}
        create={
          canCreate
            ? {
                label: t('phoneNav.createShort'),
                ariaLabel: t('phoneNav.create'),
                showLabel: true,
                onSelect: () => setCreateOpen(true),
              }
            : undefined
        }
        end={[
          { id: 'search', label: t('phoneNav.search'), icon: Search, onSelect: onOpenSearch },
          { id: 'more', label: t('phoneNav.more'), icon: Menu, onSelect: () => setOpenMobile(true) },
        ]}
      />
      <PhoneCreateSheet open={createOpen} onOpenChange={setCreateOpen} />
    </>
  )
}
