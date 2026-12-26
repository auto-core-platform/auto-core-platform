import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { BankTransactionItem } from '@/api/useBankReconciliation'
import { useBankCustomerOrders, useFileBankMoney, type BankCustomerOrder } from '@/api/useBankCustomerMoney'
import type { Customer } from '@/api/types'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatCurrency } from '@/lib/format'
import { getErrorMessage } from '@/lib/error-utils'

const NO_ORDER = 'none'
/** A payment text that names a service: ask for the order, the tax arises with the receipt. */
const DOWN_PAYMENT_TEXT = /anzahlung|akonto|a[- ]?conto|deposit|down ?payment/i

function OrderSelect({
  id,
  orders,
  value,
  onChange,
}: {
  id: string
  orders: readonly BankCustomerOrder[]
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('finance')
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{t('bankReconciliation.money.order')}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="min-h-11 w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_ORDER} className="min-h-11">
            {t('bankReconciliation.money.noOrder')}
          </SelectItem>
          {orders.map((order) => (
            <SelectItem key={order.id} value={order.id} className="min-h-11">
              {t(`bankReconciliation.money.orderKind.${order.kind}`)} {order.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function useSubmitMoney(
  transaction: BankTransactionItem,
  customer: Customer | null,
  order: BankCustomerOrder | undefined,
  onDone: () => void,
) {
  const { t } = useTranslation('finance')
  const file = useFileBankMoney()
  const submit = async () => {
    if (!customer) return
    const base = { transactionId: transaction.id, expectedVersion: transaction.version }
    try {
      await file.mutateAsync(
        order ? { ...base, kind: 'downPayment', order } : { ...base, kind: 'credit', customerId: customer.id },
      )
      toast.success(t(order ? 'bankReconciliation.money.downPaymentDone' : 'bankReconciliation.money.creditDone'))
      onDone()
    } catch (error) {
      toast.error(getErrorMessage(error, t('bankReconciliation.money.failed')))
    }
  }
  return { submit, isPending: file.isPending }
}

function CustomerMoneyForm({ transaction, onDone }: { transaction: BankTransactionItem; onDone: () => void }) {
  const { t } = useTranslation(['finance', 'common'])
  const id = useId()
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [orderId, setOrderId] = useState(NO_ORDER)
  const orders = useBankCustomerOrders(customer?.id)
  const order = orders.data?.find((candidate) => candidate.id === orderId)
  const reason = customer ? null : t('finance:bankReconciliation.money.chooseCustomer')
  const asksForOrder = DOWN_PAYMENT_TEXT.test(transaction.reference_text ?? '') && !order
  const { submit, isPending } = useSubmitMoney(transaction, customer, order, onDone)

  return (
    <div className="space-y-3">
      <p className="text-sm tabular-nums">
        {formatCurrency(Number(transaction.amount))} · {transaction.reference_text}
      </p>
      <div className="space-y-1.5">
        <span id={`${id}-customer`} className="text-sm font-medium">
          {t('finance:bankReconciliation.money.customer')}
        </span>
        <CustomerSearch
          value={customer}
          labelledBy={`${id}-customer`}
          onChange={(next) => {
            setCustomer(next)
            setOrderId(NO_ORDER)
          }}
        />
      </div>
      {customer ? <OrderSelect id={`${id}-order`} orders={orders.data ?? []} value={orderId} onChange={setOrderId} /> : null}
      {orders.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('finance:bankReconciliation.money.ordersFailed')}
        </p>
      ) : null}
      {asksForOrder ? (
        <p className="text-sm font-medium" data-testid="bank-money-order-hint">
          {t('finance:bankReconciliation.money.orderHint')}
        </p>
      ) : null}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" className="min-h-11" onClick={onDone}>
          {t('common:actions.cancel')}
        </Button>
        <div className="space-y-1">
          <Button
            type="button"
            className="min-h-11 w-full"
            disabled={!customer || isPending}
            aria-describedby={disabledReasonDescribedBy(`${id}-reason`, reason)}
            onClick={() => void submit()}
          >
            {t(order ? 'finance:bankReconciliation.money.bookDownPayment' : 'finance:bankReconciliation.money.keepAsCredit')}
          </Button>
          <DisabledReason id={`${id}-reason`} reason={reason} />
        </div>
      </DialogFooter>
    </div>
  )
}

/** AUT-2925: customer money without an invoice becomes credit, or a down payment invoice for a known order. */
export function BankCustomerMoneyDialog({
  transaction,
  open,
  onOpenChange,
}: {
  transaction: BankTransactionItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation('finance')
  if (!transaction) return null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>{t('bankReconciliation.money.title')}</DialogTitle>
            <InfoHint label={t('bankReconciliation.money.title')}>{t('bankReconciliation.money.info')}</InfoHint>
          </div>
        </DialogHeader>
        <CustomerMoneyForm key={transaction.id} transaction={transaction} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
