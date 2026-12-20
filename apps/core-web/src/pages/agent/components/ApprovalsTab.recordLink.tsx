import type { ReactNode } from 'react'
import { generatePath } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

const TARGET_ROUTES: Record<string, string> = {
  workshoporder: APP_ROUTE_PATHS.workshopOrderDetail,
  customer: APP_ROUTE_PATHS.customerDetail,
  vehicle: APP_ROUTE_PATHS.vehicleDetail,
  invoice: APP_ROUTE_PATHS.salesInvoiceDetail,
}

/** Detail route of a record, or null when the type is unknown or the id is missing. */
export function resolveRecordPath(
  entityType: string | null | undefined,
  entityId: string | null | undefined,
): string | null {
  if (!entityType || !entityId) return null
  const pattern = TARGET_ROUTES[entityType.replace(/[_\s-]/g, '').toLowerCase()]
  return pattern ? generatePath(pattern, { id: entityId }) : null
}

/** Opens the record in a new tab so the supervision list keeps its filter and scroll position. */
export function RecordLink({
  to,
  testId,
  children,
}: {
  to: string
  testId: string
  children: ReactNode
}) {
  const { t } = useTranslation('agent')
  return (
    <a
      href={to}
      target="_blank"
      rel="noopener"
      data-testid={testId}
      className="inline-flex min-h-11 items-center font-bold text-foreground underline underline-offset-2 hover:text-primary lg:min-h-0"
    >
      {children}
      <span className="sr-only"> ({t('approvals.opensInNewTab')})</span>
    </a>
  )
}
