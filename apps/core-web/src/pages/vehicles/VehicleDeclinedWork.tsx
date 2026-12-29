import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import { useVehicleDeclinedWork } from '@/api/workshop-estimates'
import { can } from '@/access/access'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatCurrency, formatDate } from '@/lib/format'

/** AUT-3886: recommended work the customer declined, so the next visit can offer it again. Empty: no card. */
export function VehicleDeclinedWork({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const { data, isError } = useVehicleDeclinedWork(vehicleId, can(access, 'workshop.estimate.read'))

  if (isError) return <p className="text-sm text-muted-foreground">{t('declinedWork.loadFailed')}</p>
  if (!data?.length) return null

  return (
    <Card data-testid="vehicle-declined-work">
      <CardHeader>
        <CardTitle className="text-base">{t('declinedWork.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {data.map((entry) => (
            <li key={`${entry.workshop_order_id}-${entry.title}-${entry.declined_at}`} className="py-1">
              <Link to={`/workshop/orders/${entry.workshop_order_id}`} className="flex min-h-11 items-center justify-between gap-3 text-sm">
                <span className="min-w-0 break-words">
                  <span className="font-medium">{entry.title}</span>
                  <span className="block text-xs text-muted-foreground">
                    {t('declinedWork.declinedOn', { date: formatDate(entry.declined_at) })} · {entry.order_number}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">{formatCurrency(Number(entry.gross))}</span>
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
