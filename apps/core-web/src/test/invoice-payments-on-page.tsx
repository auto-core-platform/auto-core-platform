import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import type { Invoice } from '@/api/types'
import { InvoicePaymentCard } from '@/components/finance/InvoicePaymentCard'
import { InvoicePaymentDialogs } from '@/components/finance/InvoicePaymentDialogs'
import { useInvoicePayments } from '@/components/finance/use-invoice-payments'
import { useInvoiceNotices } from '@/pages/sales/use-invoice-notices'

type Props = {
  status?: string
  siteId?: string | null
  /** The step that the main button of the page has already taken. */
  mainId?: string
}

const NO_SITE = { isOtherSite: false, siteName: null, siteId: null, canSwitch: false, multiSite: false }

/** The money part of the invoice page as the page puts it together: notices, payment card and the dialogs of its steps. */
export function InvoicePaymentsOnPage({ status = 'ISSUED', siteId = null, mainId }: Props) {
  const invoice = { id: 'inv-1', status, invoice_number: 'RE-1' } as Invoice
  const visible = status !== 'DRAFT' && status !== 'CANCELLED'
  const payments = useInvoicePayments(invoice, siteId, { readable: true, visible })
  const notices = useInvoiceNotices(invoice, { site: NO_SITE, payments, groupsFailed: false })
  return (
    <>
      {notices.map(({ id, content }) => <div key={id}>{content}</div>)}
      <InvoicePaymentCard payments={payments} customerName="" mainId={mainId} />
      <InvoicePaymentDialogs payments={payments} />
    </>
  )
}

export function renderInvoicePayments({ children, ...props }: Props & { children?: ReactNode } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <InvoicePaymentsOnPage {...props} />
        {children}
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
