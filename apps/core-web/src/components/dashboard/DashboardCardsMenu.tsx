import { useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { useFixedDashboardCards } from '@/components/dashboard/use-fixed-dashboard-cards'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'

/** Hide fixed dashboard cards and bring them back, saved per user (AUT-2851). */
export function DashboardCardsMenu() {
  const { t } = useInspectionTranslation('workshop')
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['workshop'])
  const { available, ready, canHide, hidden, setHidden } = useFixedDashboardCards()
  const [open, setOpen] = useState(false)
  // Cmd+K opens the menu through `?action=`.
  useActionParamOpen(ENTITY_ACTION_IDS.dashboardToggleCards, () => setOpen(true))

  if (!canHide || !ready || available.length === 0 || bundleStatus !== 'ready') return null

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="min-h-11 min-w-11" aria-label={t('dashboard.toggleCards')}>
          <SlidersHorizontal aria-hidden="true" />
          <span className="max-sm:hidden">{t('dashboard.cardsButton')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {available.map((card) => (
          <DropdownMenuCheckboxItem
            key={card}
            className="min-h-11"
            checked={!hidden.has(card)}
            onCheckedChange={(checked) => setHidden(card, !checked)}
            // Several cards are usually switched in one go, so the menu stays open.
            onSelect={(event) => event.preventDefault()}
          >
            {t(`dashboard.cards.${card}`)}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
