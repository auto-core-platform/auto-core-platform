import { useTranslation } from 'react-i18next'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

export type InvoiceView = 'list' | 'backlog'

/** Invoice list first; "Abzurechnen (n)" stays one tap away while orders are waiting for an invoice. */
export function InvoiceViewTabs({
  view,
  onChange,
  backlogTotal,
}: {
  view: InvoiceView
  onChange: (view: InvoiceView) => void
  backlogTotal: number
}) {
  const { t } = useTranslation('sales')
  if (backlogTotal <= 0) return null
  return (
    <Tabs value={view} onValueChange={(next) => onChange(next === 'backlog' ? 'backlog' : 'list')}>
      <TabsList aria-label={t('invoices.list.tabs.label')} data-testid="invoice-view-tabs">
        <TabsTrigger value="list" data-testid="invoice-tab-list">
          {t('invoices.list.tabs.invoices')}
        </TabsTrigger>
        <TabsTrigger value="backlog" data-testid="invoice-tab-backlog">
          {t('invoices.list.backlog.title', { count: backlogTotal })}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  )
}
