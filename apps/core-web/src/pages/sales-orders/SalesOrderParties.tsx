import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import type { SalesOrder } from '@/api/types'
import { useCompanyCountry } from '@/components/customers/use-company-country'
import { OverdueInvoicesHint } from '@/components/customers/OverdueInvoicesHint'
import { DocumentFactsBar, type DocumentFact } from '@/components/document/DocumentFactsBar'
import { Button } from '@/components/ui/button'
import { canUpdateSalesOrder } from '@/features/actions/action-role-predicates'
import { createSalesOrderBillToAction } from '@/features/actions/bill-to-actions'
import { createSalesOrderChangeCustomerAction } from '@/features/actions/page-control-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions, usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { formatCountryName } from '@/pages/customers/customer-country'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'
import { vehicleOptionLabel } from './sales-order-form'
import { SalesOrderBillToEditor, SalesOrderBillToWarnings } from './SalesOrderBillTo'
import { SalesOrderBlockNotice } from './SalesOrderBlockNotice'
import { isSalesOrderEditable } from './SalesOrderLinesEditor'
import { SalesOrderRecipientControls } from './SalesOrderRecipientControls'
import { WalkInCompanyInvoice } from './WalkInCompanyInvoice'

type Field = 'customer' | 'billTo'

/** The button stays at the end; a long payer address takes a second row. */
const BAR = 'sm:flex-nowrap [&>dl]:gap-x-5'

function FactLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Button variant="link" className="h-auto max-w-full justify-start whitespace-normal p-0 text-left max-sm:min-h-11" asChild>
      <Link to={to}>{children}</Link>
    </Button>
  )
}

function Detail({ children }: { children: ReactNode }) {
  return <span className="font-normal text-muted-foreground [overflow-wrap:anywhere]"> · {children}</span>
}

/** Billing address in one line; the country only when it is not the company's own. */
function useBillingAddress({ address_street: street, address_zip: zip, address_city: city, address_country: country }: SalesOrder['customer']) {
  const { i18n } = useTranslation()
  const home = useCompanyCountry()
  const place = [zip, city].map((part) => part?.trim()).filter(Boolean).join(' ')
  const line = [street?.trim(), place].filter(Boolean)
  if (line.length === 0) return ''
  if (home && country && country !== home) line.push(formatCountryName(country, i18n.language))
  return line.join(', ')
}

function Payer({ customer, billTo }: { customer: SalesOrder['customer']; billTo: SalesOrder['bill_to_customer'] }) {
  const { t } = useTranslation('sales')
  const address = useBillingAddress(billTo ?? customer)
  // The shared walk-in customer has no address of the buyer.
  const shown = address && (billTo || !customer.is_walk_in)
  return (
    <>
      {billTo ? getCustomerDisplayName(billTo) : t('orders.detail.billTo.self')}
      {shown ? <Detail>{address}</Detail> : null}
    </>
  )
}

/** Customer, vehicle and payer, each once. */
function useParties({ customer, vehicle, bill_to_customer: billTo }: SalesOrder): DocumentFact[] {
  const { t } = useTranslation('sales')
  const name = customer.type === 'COMPANY' ? customer.company_name : `${customer.first_name} ${customer.last_name}`
  const contact = customer.email || customer.phone
  return [
    {
      id: 'customer',
      label: t('orders.detail.customer'),
      testId: 'sales-order-customer',
      // AUT-3368: the walk-in customer has no contact data and no profile.
      value: customer.is_walk_in ? (
        name
      ) : (
        <>
          <FactLink to={`/customers/${customer.id}`}>{name}</FactLink>
          {contact ? <Detail>{contact}</Detail> : null}
        </>
      ),
    },
    ...(vehicle
      ? [
          {
            id: 'vehicle',
            label: t('orders.detail.vehicle'),
            testId: 'sales-order-vehicle',
            value: (
              <>
                <FactLink to={`/vehicles/${vehicle.id}`}>{vehicleOptionLabel(vehicle)}</FactLink>
                {vehicle.vin ? <Detail>{t('orders.detail.vinLabel', { vin: vehicle.vin })}</Detail> : null}
              </>
            ),
          },
        ]
      : []),
    {
      id: 'billTo',
      label: t('orders.detail.billTo.title'),
      testId: 'sales-order-bill-to-value',
      value: <Payer customer={customer} billTo={billTo} />,
    },
  ]
}

/** Cmd+K offers customer and recipient on their own; both open the same fields. */
function useChangeActions(order: SalesOrder, open: (field: Field) => void) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const customerAction = useMemo(() => createSalesOrderChangeCustomerAction(t), [t])
  const customerActions = useMemo(() => [customerAction], [customerAction])
  const billToActions = useMemo(() => [createSalesOrderBillToAction(t)], [t])
  const record = useMemo(() => ({ id: order.id, enabled: true }), [order.id])
  const runContext = useMemo(() => ({ run: () => open('customer') }), [open])
  const billToContext = useMemo(() => ({ startEditing: () => open('billTo') }), [open])
  usePublishPageActions(customerActions, record, runContext, access)
  usePublishCurrentRecordActions('sales_order', record, billToActions, billToContext, access, order.order_number)
  return { action: customerAction, record, runContext, access }
}

/** "Ändern" for all three. */
function EditableParties({ order, facts }: { order: SalesOrder; facts: DocumentFact[] }) {
  const { t } = useTranslation('sales')
  const [field, setField] = useState<Field | null>(null)
  // Closing brings the focus back to the button that opened the fields.
  const returnFocus = useRef(false)
  const open = useStableRun((next: Field) => setField(next))
  const change = useChangeActions(order, open)
  const close = () => {
    returnFocus.current = true
    setField(null)
  }
  const takeFocusBack = (button: HTMLButtonElement | null) => {
    if (!button || !returnFocus.current) return
    returnFocus.current = false
    button.focus()
  }

  return (
    <>
      <DocumentFactsBar
        facts={facts}
        className={BAR}
        label={t('orders.detail.partiesAria')}
        action={
          field ? (
            <Button variant="outline" size="sm" className="min-h-11 sm:pointer-fine:min-h-9" data-action-exempt="ui-state" onClick={close}>
              {t('orders.detail.partiesClose')}
            </Button>
          ) : (
            <RegistryActionButton
              ref={takeFocusBack}
              {...change}
              size="sm"
              showIcon={false}
              className="min-h-11 sm:pointer-fine:min-h-9"
              aria-label={t('orders.detail.partiesChange')}
            />
          )
        }
      />
      {field ? (
        <div
          className="grid items-start gap-4 rounded-lg border bg-card p-4 md:grid-cols-3"
          role="group"
          aria-label={t('orders.detail.partiesChange')}
          data-testid="sales-order-parties-editor"
        >
          <SalesOrderRecipientControls order={order} initialFocus={field === 'customer'} />
          <SalesOrderBillToEditor key={field} order={order} initialFocus={field === 'billTo'} />
        </div>
      ) : null}
    </>
  )
}

/**
 * Who the order is for, below the title: customer, vehicle and payer with the billing address. They stay changeable until there is
 * an invoice; a counter sale moves to a named customer with its own button instead (AUT-3368).
 */
export function SalesOrderParties({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const facts = useParties(order)
  const { customer } = order
  const editable = canUpdateSalesOrder(access) && isSalesOrderEditable(order) && !customer.is_walk_in

  return (
    <div className="flex flex-col gap-2">
      {editable ? (
        <EditableParties key={order.id} order={order} facts={facts} />
      ) : (
        <DocumentFactsBar
          facts={facts}
          label={t('orders.detail.partiesAria')}
          action={customer.is_walk_in ? <WalkInCompanyInvoice order={order} /> : null}
        />
      )}
      <div className="flex flex-col items-start gap-2 empty:hidden">
        <OverdueInvoicesHint customerId={customer.id} />
        <SalesOrderBlockNotice blockLevel={customer.block_level} blockReason={customer.block_reason} />
        <SalesOrderBillToWarnings billTo={order.bill_to_customer} />
      </div>
    </div>
  )
}
