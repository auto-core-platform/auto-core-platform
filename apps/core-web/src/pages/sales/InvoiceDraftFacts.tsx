import { useId, useRef, useState, type ReactNode } from 'react'
import { format } from 'date-fns'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { Customer } from '@/api/types'
import { CustomerBlockBadge } from '@/components/customers/CustomerBlockBadge'
import { useCompanyCountry } from '@/components/customers/use-company-country'
import { DocumentFactsBar, type DocumentFact } from '@/components/document/DocumentFactsBar'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDate } from '@/lib/format'
import { formatCountryName } from '@/pages/customers/customer-country'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'
import { isFreeInvoice } from './free-invoice'
import { useInvoiceDraft } from './invoice-draft-context'
import { InvoiceDraftDateFields, useDraftDateMessages, type DraftDateMessage } from './InvoiceDraftDates'

const BUTTON = 'min-h-11 sm:pointer-fine:h-8 sm:pointer-fine:min-h-8'
/** The button stays at the end; a long address takes a second row. */
const BAR = 'sm:flex-nowrap md:py-1.5 [&>dl]:gap-x-6'

const day = (date: Date) => formatDate(format(date, 'yyyy-MM-dd'))

/** A name or number that opens its record for members who may read it. */
function FactLink({ to, allowed, children }: { to: string; allowed: boolean; children: ReactNode }) {
  if (!allowed) return <span>{children}</span>
  return <Button variant="link" className="h-auto max-w-full justify-start whitespace-normal p-0 text-left max-sm:py-3" asChild><Link to={to}>{children}</Link></Button>
}

/** Street, town and e-mail as they go on the invoice; the country only when it is not the company's own. */
function useContactLine(customer: Customer | null) {
  const { t, i18n } = useTranslation('sales')
  const home = useCompanyCountry()
  if (!customer) return null
  const { address_street: street, address_zip: zip, address_city: city, address_country: country, email } = customer
  const place = [zip, city].filter(Boolean).join(' ')
  const abroad = home && country && country !== home ? formatCountryName(country, i18n.language) : null
  const address = [street?.trim() || t('invoices.draft.noStreet'), place, abroad].filter(Boolean).join(', ')
  return [address, email].filter(Boolean).join(' · ')
}

/** Who ordered, when someone else gets the invoice (AUT-3337). */
function OrderedBy() {
  const { t } = useTranslation('sales')
  const { invoice, editor } = useInvoiceDraft()
  const orderedBy = invoice.sales_order?.customer
  if (!editor.customer || !orderedBy || orderedBy.id === editor.customer.id) return null
  return <span data-testid="invoice-draft-ordered-by">{t('invoices.draft.billedFor', { name: getCustomerDisplayName(orderedBy) })}</span>
}

function useCustomerFact(): DocumentFact {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const { editor: { customer } } = useInvoiceDraft()
  const contact = useContactLine(customer)
  return {
    id: 'customer',
    label: t('invoices.draft.billTo'),
    testId: 'invoice-draft-customer',
    important: true,
    value: customer ? (
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
        <FactLink to={APP_ROUTE_PATHS.customerDetail.replace(':id', customer.id)} allowed={can(access, 'customer.read')}>{getCustomerDisplayName(customer)}</FactLink>
        <CustomerBlockBadge blockLevel={customer.block_level} blockReason={customer.block_reason} />
      </span>
    ) : (
      <span className="text-destructive">{t('invoices.draft.blockReason.customer')}</span>
    ),
    detail: contact ? <><OrderedBy /><span className="[[data-testid]+&]:before:content-['_·_']">{contact}</span></> : null,
  }
}

/** Order the draft came from; a free invoice has none (AUT-3333). */
function useOrderFact(number: string | undefined): DocumentFact | null {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const { invoice } = useInvoiceDraft()
  if (isFreeInvoice(invoice) || !invoice.sales_order_id) return null
  const shown = number ?? invoice.sales_order?.order_number
  if (!shown) return null
  return {
    id: 'order',
    label: t('invoices.detail.order'),
    value: <FactLink to={APP_ROUTE_PATHS.salesOrderDetail.replace(':id', invoice.sales_order_id)} allowed={can(access, 'sales.order.read')}>{shown}</FactLink>,
  }
}

/** A date with what is unusual about it, unless the field below says it. */
function DateValue({ children, message }: { children: ReactNode; message: DraftDateMessage | null | undefined }) {
  if (!message) return children
  const tone = message.refused ? 'text-destructive' : 'text-warning'
  return <span className={tone}>{children} ({message.text})</span>
}

function useDateFacts(messages: Partial<ReturnType<typeof useDraftDateMessages>>): DocumentFact[] {
  const { t } = useTranslation('sales')
  const { editor: { dueDate, supplyDate, supplyDateTo } } = useInvoiceDraft()
  const from = supplyDate ? day(supplyDate) : t('invoices.draft.setOnIssue')
  const supply = supplyDate && supplyDateTo ? `${from} – ${day(supplyDateTo)}` : from
  return [
    { id: 'due', label: t('invoices.draft.dueDate'), important: true, value: <DateValue message={messages.dueDate}>{dueDate ? day(dueDate) : t('invoices.draft.dueByTerms')}</DateValue> },
    { id: 'supply', label: t('invoices.draft.supplyDate'), value: <DateValue message={messages.supplyDate ?? messages.supplyDateTo}>{supply}</DateValue> },
    { id: 'date', label: t('invoices.draft.invoiceDate'), testId: 'invoice-draft-date', value: t('invoices.draft.setOnIssue') },
  ]
}

/**
 * Open by the button or by a problem. A refused value keeps the fields open, because it can only be put right there; an
 * unusual one opens them once and can be closed again.
 */
function useFieldsOpen(messages: ReturnType<typeof useDraftDateMessages>) {
  const { editor, autosave, readOnly } = useInvoiceDraft()
  const said = Object.values(messages).filter((message) => message !== null)
  const isRefused = !editor.customer || autosave.invalidDates.hasInvalid || said.some((message) => message.refused)
  // Before the draft is in the editor nothing is missing yet.
  const topic = !autosave.isLoaded ? '' : isRefused ? 'refused' : said.map((message) => message.text).join()
  const [state, setState] = useState({ open: false, topic: '' })
  if (state.topic !== topic) setState({ open: state.open || topic !== '', topic })
  const setOpen = (open: boolean) => setState({ open, topic })
  return { open: state.open && !readOnly, isRefused, setOpen }
}

/** Customer and dates together, below the facts. */
function Fields() {
  const { t } = useTranslation('sales')
  const { editor, autosave } = useInvoiceDraft()
  const labelId = useId()
  return (
    <div
      className="grid items-start gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]"
      role="group"
      aria-label={t('invoices.draft.changeAria')}
      data-testid="invoice-draft-fields"
    >
      <div className="flex min-w-0 flex-col gap-2" data-slot="customer-search">
        <Label id={labelId} className="flex h-5 items-center">{t('invoices.draft.billTo')}</Label>
        <CustomerSearch value={editor.customer} onChange={editor.setCustomer} labelledBy={labelId} />
      </div>
      <InvoiceDraftDateFields editor={editor} autosave={autosave} />
    </div>
  )
}

/** Who gets the invoice, from which order and by when; "Ändern" opens customer and dates below it. */
export function InvoiceDraftFacts({ orderNumber }: { orderNumber: string | undefined }) {
  const { t } = useTranslation('sales')
  const { editor, readOnly } = useInvoiceDraft()
  const messages = useDraftDateMessages({ editor })
  const { open, isRefused, setOpen } = useFieldsOpen(messages)
  const button = useRef<HTMLButtonElement>(null)
  const customer = useCustomerFact()
  const order = useOrderFact(orderNumber)
  const [due, ...dates] = useDateFacts(open ? {} : messages)
  const toggle = () => {
    setOpen(!open)
    button.current?.focus()
  }
  return (
    <div className="flex flex-col gap-2">
      <DocumentFactsBar
        facts={[customer, ...(order ? [order] : []), due, ...dates]}
        expanded={open}
        className={BAR}
        label={t('invoices.draft.factsAria')}
        action={readOnly ? null : (
          <Button ref={button} variant="outline" size="sm" className={BUTTON} data-action-exempt="ui-state" aria-expanded={open} aria-label={open ? undefined : t('invoices.draft.changeAria')} disabled={open && isRefused} onClick={toggle}>
            {t(open ? 'orders.detail.partiesClose' : 'orders.detail.change')}
          </Button>
        )}
      />
      {open ? <Fields /> : null}
    </div>
  )
}
