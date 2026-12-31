import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useBillableOrders } from '@/api/invoice-backlog'
import { InvoiceBacklogPanel } from './InvoiceBacklogPanel'
import { UnbilledDeliveriesPanel } from './UnbilledDeliveriesPanel'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

export type InvoiceView = 'list' | 'backlog' | 'delivered'

const toView = (value: string | null): InvoiceView => (value === 'backlog' || value === 'delivered' ? value : 'list')

/** Invoice list first; "Abzurechnen (n)" and "Geliefert, nicht abgerechnet (n)" stay one tap away while something waits there. */
export function InvoiceViewTabs({
  view,
  onChange,
  backlogTotal,
  deliveredTotal = 0,
}: {
  view: InvoiceView
  onChange: (view: InvoiceView) => void
  backlogTotal: number
  deliveredTotal?: number
}) {
  const { t } = useTranslation('sales')
  if (backlogTotal <= 0 && deliveredTotal <= 0) return null
  return (
    <Tabs value={view} onValueChange={(next) => onChange(toView(next))}>
      <TabsList aria-label={t('invoices.list.tabs.label')} data-testid="invoice-view-tabs">
        <TabsTrigger value="list" data-testid="invoice-tab-list">
          {t('invoices.list.tabs.invoices')}
        </TabsTrigger>
        {backlogTotal > 0 && (
          <TabsTrigger value="backlog" data-testid="invoice-tab-backlog">
            {t('invoices.list.backlog.title', { count: backlogTotal })}
          </TabsTrigger>
        )}
        {deliveredTotal > 0 && (
          <TabsTrigger value="delivered" data-testid="invoice-tab-delivered">
            {t('invoices.list.delivered.title', { count: deliveredTotal })}
          </TabsTrigger>
        )}
      </TabsList>
    </Tabs>
  )
}

/** Tabs plus their panels (`?view=backlog` and `?view=delivered` open a tab, e.g. from the workshop KPI link); `children` (the invoice list) shows unless another tab is open. */
export function InvoiceBacklogSwitch({ children }: { children: ReactNode }) {
  const [searchParams] = useSearchParams()
  const [view, setView] = useState<InvoiceView>(toView(searchParams.get('view')))
  const { data } = useBillableOrders()
  const totals = { list: 1, backlog: data?.total ?? 0, delivered: data?.unbilled_delivery_total ?? 0 }
  // A tab that ran empty is gone: the list shows again.
  const shown = totals[view] > 0 ? view : 'list'
  return (
    <>
      <InvoiceViewTabs view={shown} onChange={setView} backlogTotal={totals.backlog} deliveredTotal={totals.delivered} />
      <InvoiceBacklogPanel showRows={shown === 'backlog'} />
      {shown === 'delivered' ? <UnbilledDeliveriesPanel rows={data?.unbilled_deliveries ?? []} /> : null}
      {shown === 'list' ? children : null}
    </>
  )
}
