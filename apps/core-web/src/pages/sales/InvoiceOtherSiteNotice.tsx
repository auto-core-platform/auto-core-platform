import { MapPin } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'

/** Payments are recorded at the invoice's site: says so before anyone fills in a form that would end in a 404. */
export function InvoiceOtherSiteNotice({ siteName, canSwitch }: { siteName: string | null; canSwitch: boolean }) {
  const { t } = useTranslation('sales')
  const site = siteName ?? t('invoices.detail.otherSite.unknown')
  return (
    <Alert role="status" data-testid="invoice-other-site-notice" className="max-sm:min-h-11">
      <MapPin aria-hidden="true" className="size-4 shrink-0" />
      <AlertDescription>
        {canSwitch
          ? t('invoices.detail.otherSite.switchable', { site })
          : t('invoices.detail.otherSite.noAccess', { site })}
      </AlertDescription>
    </Alert>
  )
}
