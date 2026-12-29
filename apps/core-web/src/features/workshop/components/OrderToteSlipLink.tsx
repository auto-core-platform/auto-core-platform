import { useEffect } from 'react'
import { Printer } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { Button } from '@/components/ui/button'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { createToteSlipOpenAction } from '@/features/actions/tote-slip-open-action'
import { toteSlipHref } from '../tote-slip'
import { getToteSlipLines } from '../tote-slip-lines'

const PALETTE_KEY = 'tote-slip'

/** The box still holds parts: it has a tote, the order did not end early and something is still staged. */
function hasStagedBox(order: WorkshopOrder): boolean {
  if (!(order.stagingLocationId ?? order.staging_location_id)) return false
  if (order.status === 'CANCELLED' || order.aborted_at) return false
  return getToteSlipLines(order).some((line) => line.stagedQuantity > 0)
}

function SlipLink({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const navigate = useNavigate()
  const href = toteSlipHref(orderId, null, '')
  const label = t('pick.drawer.printSlip')
  const heading = t('toteSlip.title')

  useEffect(() => {
    const items = mapRegistryActionsToPalette(
      [createToteSlipOpenAction(label, href)],
      access,
      {},
      { navigate },
      () => heading,
    )
    publishSelectionPaletteSection({ heading, items }, PALETTE_KEY)
    return () => publishSelectionPaletteSection(null, PALETTE_KEY)
  }, [access, heading, href, label, navigate])

  return (
    <Button asChild variant='outline' className='min-h-11 self-start'>
      <Link to={href}>
        <Printer className='mr-2 h-4 w-4' />
        {label}
      </Link>
    </Button>
  )
}

/** AUT-4092: the tote slip stays printable from the order, not only from the pick confirmation. */
export function OrderToteSlipLink({ order }: { order: WorkshopOrder }) {
  return hasStagedBox(order) ? <SlipLink orderId={order.id} /> : null
}
