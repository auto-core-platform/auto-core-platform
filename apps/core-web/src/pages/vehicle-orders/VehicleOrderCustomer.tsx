import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { fetchVehicleOrderDocument, useReopenVehicleOrder, type VehicleOrder } from '@/api/vehicle-orders'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import {
  createVehicleOrderCustomerActions,
  createVehicleOrderDocumentAction,
  type VehicleOrderCustomerContext,
} from '@/features/actions/vehicle-order-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDateTime, formatIsoDateOnlyLocalized } from '@/lib/format/display'
import { openDocumentInNewTab } from '@/lib/open-document'
import { useSellerEmployees } from '@/pages/vehicle-stock/useVehicleSaleSeller'
import { CustomerDialog, UploadDialog, WithdrawDialog } from './VehicleOrderCustomerDialogs'

type Dialog = 'customer' | 'upload' | 'withdraw'

function CustomerFacts({ order }: { order: VehicleOrder }) {
  const { t, i18n } = useTranslation('vehicleStock')
  const sellers = useSellerEmployees()
  if (!order.customer_id) return <p className="font-medium">{t('orders.forStock')}</p>
  const seller = sellers.find((employee) => employee.id === order.seller_employee_id)?.name
  const rows: [string, string | undefined | null][] = [
    [t('orders.customer.price'), formatCurrency(order.agreed_price_gross)],
    [t('orders.customer.seller'), seller],
    [
      t('orders.customer.contractDate'),
      order.contract_date ? formatIsoDateOnlyLocalized(order.contract_date, i18n.language) : null,
    ],
    [t('orders.customer.depositNote'), order.deposit_note],
  ]
  return (
    <>
      <p className="font-medium" data-testid="vehicle-order-customer-name">
        {order.customer_name}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {rows.map(([label, value]) =>
          value ? (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </>
  )
}

function SignatureBadge({ state }: { state: VehicleOrder['signature_state'] }) {
  const { t } = useTranslation('vehicleStock')
  if (state === 'NONE') return null
  return (
    <span className="inline-flex items-center gap-1">
      <Badge variant={state === 'SIGNED' ? 'secondary' : 'destructive'} data-testid="vehicle-order-signature">
        {t(`orders.customer.signature.${state}`)}
      </Badge>
      {state === 'SIGNED' ? (
        <InfoHint label={t('orders.customer.lockedLabel')}>{t('orders.customer.lockedHint')}</InfoHint>
      ) : null}
    </span>
  )
}

const openSignedPdf = (order: VehicleOrder, document: VehicleOrder['documents'][number], failed: string) =>
  openDocumentInNewTab(
    () => fetchVehicleOrderDocument(order.id, document.id),
    `${order.order_number}-v${document.version}.pdf`,
  ).catch((error: unknown) => {
    toast.error(getErrorMessage(error, failed))
  })

/** Strg+K opens the newest signed PDF; older ones stay on their rows. */
function usePublishNewestDocument(order: VehicleOrder) {
  const { t } = useTranslation('vehicleStock')
  const access = useAccess()
  // The list comes newest first.
  const newest = order.documents[0]
  const definitions = useMemo(() => (newest ? [createVehicleOrderDocumentAction(t)] : []), [newest, t])
  const record = useMemo(() => ({ id: order.id }), [order.id])
  const context = useMemo(
    () => ({ open: () => (newest ? openSignedPdf(order, newest, t('orders.loadFailed')) : undefined) }),
    [order, newest, t],
  )
  usePublishCurrentRecordActions('vehicle_order', record, definitions, context, access, t('orders.title'))
}

function SignedDocuments({ order }: { order: VehicleOrder }) {
  const { t, i18n } = useTranslation('vehicleStock')
  const access = useAccess()
  const action = createVehicleOrderDocumentAction(t)
  if (order.documents.length === 0) return null
  return (
    <ul className="space-y-2 text-sm" data-testid="vehicle-order-documents">
      {order.documents.map((document) => (
        <li key={document.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
          <span>
            {t('orders.customer.version', { version: document.version })}
            <span className="block text-muted-foreground">
              {[formatIsoDateOnlyLocalized(document.signed_on, i18n.language), document.customer_name].join(' · ')}
            </span>
          </span>
          <RegistryActionButton
            action={action}
            record={document}
            runContext={{
              open: () => openSignedPdf(order, document, t('orders.loadFailed')),
            }}
            access={access}
            size="sm"
            className="max-sm:min-h-11"
            aria-label={`${t('orders.customer.openDocument')} ${t('orders.customer.version', { version: document.version })}`}
          />
        </li>
      ))}
    </ul>
  )
}

function CustomerHistory({ changes }: { changes: VehicleOrder['customer_changes'] }) {
  const { t } = useTranslation('vehicleStock')
  if (changes.length === 0) return null
  return (
    <ul className="space-y-2 text-sm" data-testid="vehicle-order-customer-history">
      {changes.map((change) => (
        <li key={change.id} className="border-t pt-2">
          <span className="font-medium">{t(`orders.customer.changes.${change.kind}`)}</span>: {change.customer_name}
          <span className="block break-words text-muted-foreground">
            {[change.user_name, formatDateTime(change.createdAt), change.reason].filter(Boolean).join(' · ')}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** The dialog states of the card and what its actions do, also from Strg+K. */
function useCustomerActions(order: VehicleOrder, flush: () => Promise<boolean>) {
  const { t } = useTranslation('vehicleStock')
  const access = useAccess()
  const { mutateAsync: reopenOrder } = useReopenVehicleOrder()
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const actions = useMemo(() => createVehicleOrderCustomerActions(t), [t])
  const record = useMemo(
    () => ({
      id: order.id,
      status: order.status,
      hasCustomer: Boolean(order.customer_id),
      signature: order.signature_state,
    }),
    [order.id, order.status, order.customer_id, order.signature_state],
  )
  const context = useMemo<VehicleOrderCustomerContext>(() => {
    // What the form shows is stored first, so the customer is asked to sign the current configuration.
    const open = (next: Dialog) => () => void flush().then((stored) => (stored ? setDialog(next) : undefined))
    return {
      openCustomer: open('customer'),
      openUpload: open('upload'),
      openWithdraw: open('withdraw'),
      reopen: async (reason) => {
        try {
          await reopenOrder({ id: order.id, reason })
        } catch (error) {
          toast.error(getErrorMessage(error, t('orders.saveFailed')))
        }
      },
    }
  }, [flush, reopenOrder, order.id, t])
  const definitions = useMemo(() => Object.values(actions), [actions])
  usePublishCurrentRecordActions('vehicle_order', record, definitions, context, access, t('orders.title'))
  return { access, record, context, definitions, dialog, close: () => setDialog(null) }
}

type CustomerCardProps = { order: VehicleOrder; flush: () => Promise<boolean> }

function CustomerCard({ order, flush }: CustomerCardProps) {
  const { t } = useTranslation('vehicleStock')
  const { access, record, context, definitions, dialog, close } = useCustomerActions(order, flush)
  usePublishNewestDocument(order)
  return (
    <Card data-testid="vehicle-order-customer">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">{t('orders.sections.customer')}</CardTitle>
        <SignatureBadge state={order.signature_state} />
      </CardHeader>
      <CardContent className="space-y-3">
        <CustomerFacts order={order} />
        <div className="flex flex-wrap gap-2">
          {definitions.map((action) => (
            <RegistryActionButton
              key={action.id}
              action={action}
              record={record}
              runContext={context}
              access={access}
              size="sm"
              className="max-sm:min-h-11"
            />
          ))}
        </div>
        <SignedDocuments order={order} />
        <CustomerHistory changes={order.customer_changes} />
        {dialog === 'customer' ? <CustomerDialog order={order} onClose={close} /> : null}
        {dialog === 'upload' ? <UploadDialog order={order} onClose={close} /> : null}
        {dialog === 'withdraw' ? <WithdrawDialog order={order} onClose={close} /> : null}
      </CardContent>
    </Card>
  )
}

/** Only a saved order can have a customer. */
export function VehicleOrderCustomer({ order, flush }: { order: VehicleOrder | undefined; flush: () => Promise<boolean> }) {
  return order ? <CustomerCard order={order} flush={flush} /> : null
}

/** The customer signed the configuration; "Bestellung ändern" opens it again. */
export function isSigned(order: VehicleOrder | undefined): boolean {
  return order?.signature_state === 'SIGNED'
}
