import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateCustomer } from '@/api/customers'
import { BillToCustomerPicker } from '@/components/customers/BillToCustomerPicker'
import { useAuthSession } from '@/api/auth-session'
import { createCustomerBillToAction } from '@/features/actions/bill-to-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import { getCustomerDisplayName, type CustomerDetailResponse } from './customer-detail-model'

type Payer = { id: string; name: string } | null

function CustomerBillToEditor({ customer, value, onDone }: { customer: CustomerDetailResponse; value: Payer; onDone: () => void }) {
  const { t } = useTranslation('customers')
  const updateCustomer = useUpdateCustomer()

  const save = async (next: Payer) => {
    try {
      await updateCustomer.mutateAsync({ id: customer.id, data: { default_bill_to_customer_id: next?.id ?? null } })
      toast.success(t('billTo.saved'))
      onDone()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('billTo.saveFailed')))
    }
  }

  return (
    <BillToCustomerPicker
      value={value}
      excludeId={customer.id}
      disabled={updateCustomer.isPending}
      onChange={(next) => void save(next)}
      labels={{
        none: t('billTo.none'),
        search: t('billTo.search'),
        loading: t('billTo.loading'),
        empty: t('billTo.empty'),
        clear: t('billTo.clear'),
        ariaLabel: t('billTo.label'),
      }}
    />
  )
}

/** The customer's different payer ("Rechnungsempfänger (abweichend)"), prefilled on new workshop orders. */
export function CustomerBillToField({ customer }: { customer: CustomerDetailResponse }) {
  const { t } = useTranslation('customers')
  const [editing, setEditing] = useState(false)
  const { data: session } = useAuthSession()
  const role = session?.activeRole
  const editAction = useMemo(() => createCustomerBillToAction(t), [t])
  const record = useMemo(() => ({ id: customer.id }), [customer.id])
  const runContext = useMemo(() => ({ startEditing: () => setEditing(true) }), [])
  usePublishCurrentRecordActions('customer', record, [editAction], runContext, role, getCustomerDisplayName(customer) ?? customer.id)
  const billTo = customer.default_bill_to_customer
  const value: Payer = billTo ? { id: billTo.id, name: getCustomerDisplayName(billTo) ?? '' } : null

  return (
    <div className='pt-2 border-t' data-testid='customer-bill-to'>
      <div className='text-sm font-medium mb-1'>{t('billTo.label')}</div>
      {editing ? (
        <CustomerBillToEditor customer={customer} value={value} onDone={() => setEditing(false)} />
      ) : (
        <div className='flex items-center justify-between gap-2'>
          <span className='min-w-0 truncate text-sm' data-testid='customer-bill-to-value'>
            {value ? value.name : t('billTo.none')}
          </span>
          <RegistryActionButton
            action={editAction}
            record={record}
            runContext={runContext}
            role={role}
            size='sm'
            showIcon={false}
            className='min-h-11 shrink-0 sm:min-h-8'
          />
        </div>
      )}
    </div>
  )
}
