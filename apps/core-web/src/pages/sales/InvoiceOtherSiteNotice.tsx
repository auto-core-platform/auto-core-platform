import { MapPin } from 'lucide-react'
import { useTranslation } from 'react-i18next'

/** Payments are recorded at the invoice's site: says so before anyone fills in a form that would end in a 404. */
export function InvoiceOtherSiteNotice({ siteName, canSwitch }: { siteName: string | null; canSwitch: boolean }) {
  const { t } = useTranslation('sales')
  const site = siteName ?? t('invoices.detail.otherSite.unknown')
  return (
    <div
      role="status"
      data-testid="invoice-other-site-notice"
      className="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm"
    >
      <MapPin aria-hidden="true" className="size-4 shrink-0" />
      <span>
        {canSwitch
          ? t('invoices.detail.otherSite.switchable', { site })
          : t('invoices.detail.otherSite.noAccess', { site })}
      </span>
    </div>
  )
}
