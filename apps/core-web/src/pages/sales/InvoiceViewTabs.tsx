import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useBillableOrders } from '@/api/invoice-backlog'
import { InvoiceBacklogPanel } from './InvoiceBacklogPanel'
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

/** Tabs plus backlog panel; `children` (the invoice list) shows unless the backlog tab is open. */
export function InvoiceBacklogSwitch({ children }: { children: ReactNode }) {
  const [view, setView] = useState<InvoiceView>('list')
  const backlogTotal = useBillableOrders().data?.total ?? 0
  const showBacklog = view === 'backlog' && backlogTotal > 0
  return (
    <>
      <InvoiceViewTabs view={showBacklog ? 'backlog' : 'list'} onChange={setView} backlogTotal={backlogTotal} />
      <InvoiceBacklogPanel showRows={showBacklog} />
      {showBacklog ? null : children}
    </>
  )
}
