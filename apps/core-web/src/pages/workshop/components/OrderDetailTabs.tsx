import { NavLink } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

type OrderDetailTabsProps = {
  orderId: string
}

export function OrderDetailTabs({ orderId }: OrderDetailTabsProps) {
  const { t } = useTranslation('workshop')
  const orderPath = `/workshop/orders/${orderId}`
  const tabs = [
    { label: t('orderDetail.tabs.order'), to: orderPath, end: true },
    { label: t('orderDetail.tabs.warranty'), to: `${orderPath}/garantie-kulanz`, end: false },
  ]

  return (
    <nav aria-label={t('orderDetail.tabsNavAria')} className="flex gap-1 border-b border-border">
      {tabs.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end={tab.end}
          className={({ isActive }) =>
            cn(
              '-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors max-sm:inline-flex max-sm:min-h-11 max-sm:items-center',
              isActive
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  )
}
