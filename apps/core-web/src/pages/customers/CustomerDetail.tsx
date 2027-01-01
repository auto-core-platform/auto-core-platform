import { createCustomerPageActions, useLiftCustomerLegacyRestrictionAction } from '@/features/actions/customer-vehicle-page-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { StatusBadge } from '@/components/status/StatusBadge'
import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useCustomer } from '@/api/customers'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/layout/PageHeader'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { usePageBreadcrumbs } from '@/hooks/usePageBreadcrumbs'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { customerPhoneNumbers } from '@/lib/phone-digits'
import { ArrowLeft, Package } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getErrorMessage } from '@/lib/error-utils'
import { OpenBookingRequestsHint } from '@/components/online-booking/OpenBookingRequestsHint'
import { NewEstimateDialog } from '@/components/workshop/NewEstimateDialog'
import { CustomerAdvertisingBlock } from './advertising-block/CustomerAdvertisingBlock'
import { CustomerContactCard } from './CustomerContactCard'
import { ReturnToDraftLink } from './ReturnToDraftLink'
import { CustomerDetailTabs } from './CustomerDetailTabs'
import { CustomerNotesCard } from '@/components/customers/CustomerNotesCard'
import { ReceivablesBadge } from '@/components/customers/ReceivablesBadge'
import { LegacyOpenItemsBadge } from '@/components/customers/LegacyOpenItemsBadge'
import { CustomerBlockBadge } from '@/components/customers/CustomerBlockBadge'
import { OverdueInvoicesHint } from '@/components/customers/OverdueInvoicesHint'
import { CustomerStartService } from './CustomerStartService'
import { EInvoiceRecipientCard } from '@/components/e-invoice/EInvoiceRecipientCard'
import { CustomerGdprCard } from './gdpr/CustomerGdprCard'
import { canReadCustomerNotes } from '@/features/actions/action-role-predicates'
import { useAccess } from '@/access/use-access'
import { AuditHistoryLink } from '@/components/audit/AuditHistoryLink'
import { CustomerReceivablesCredit } from '@/components/finance/CustomerCreditNotice'
import { getCustomerDisplayName, type CustomerDetailResponse } from './customer-detail-model'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { CustomerFreeInvoiceLink } from './CustomerFreeInvoiceLink'
import { CustomerMergeDialog } from './merge/CustomerMergeDialog'
import { RecordTasksCard } from '@/components/tasks/RecordTasksCard'
import { CustomerFileStatement } from '@/components/finance/customer-statement'
import { DunningRecordSection } from '@/components/finance/dunning/record-section'

export default function CustomerDetail() {
  const { t } = useTranslation('customers')
  useEffect(() => {
    void ensureNamespaceLoaded('customers')
    void ensureNamespaceLoaded('workshop')
  }, [])
  const { id } = useParams<{ id: string }>()
  const { search } = useLocation()
  const { data: customer, isLoading, error } = useCustomer<CustomerDetailResponse>(id ?? '')
  const customerName = customer ? getCustomerDisplayName(customer) : undefined
  usePageBreadcrumbs({
    listPath: APP_ROUTE_PATHS.customers,
    currentLabel: customerName || t('detail.breadcrumbFallback'),
  })

  if (isLoading) {
    return <DetailSkeleton label={t('detail.loading')} />
  }

  if (error) {
    return (
      <div className='p-8 text-center'>
        {t('detail.loadFailed', { message: getErrorMessage(error) })}
      </div>
    )
  }

  if (!customer) {
    return <div className='p-8 text-center'>{t('detail.notFound')}</div>
  }

  // The API answers an old link of a merged record with the record it was merged into.
  if (id && customer.id !== id) {
    return <Navigate replace to={{ pathname: APP_ROUTE_PATHS.customerDetail.replace(':id', customer.id), search }} />
  }

  return <CustomerDetailContent customer={customer} />
}

function CustomerDetailContent({ customer }: { customer: CustomerDetailResponse }) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const showNotes = canReadCustomerNotes(access)
  const navigate = useNavigate()
  const [estimateOpen, setEstimateOpen] = useState(false)
  const { salesOrder, newEstimate: estimateAction, merge } = createCustomerPageActions(t)
  const actionNavigation = useRecordActionNavigation()
  const mergeDialog = useActionDialogParam(ENTITY_ACTION_IDS.customerMerge)
  const liftRestrictionAction = useLiftCustomerLegacyRestrictionAction()
  const newSalesOrder = salesOrder.isAllowed(access) && (
    <Button variant='secondary' className='max-sm:min-h-11' asChild>
      <Link data-action-id={salesOrder.id} to={salesOrder.href(customer)}>
        <Package className='mr-2 h-4 w-4' />
        {salesOrder.label}
      </Link>
    </Button>
  )

  return (
    <div className='space-y-6'>
      <ReturnToDraftLink />

      <PageHeader
        title={getCustomerDisplayName(customer)}
        leading={
          <Button variant='ghost' size='icon' asChild>
            <Link to='/customers' aria-label={t('detail.backAria')}>
              <ArrowLeft className='h-4 w-4' />
            </Link>
          </Button>
        }
        description={
          <div className='flex flex-wrap items-center gap-2'>
            {customer.type === 'COMPANY' && <Badge variant='outline'>{t('detail.companyBadge')}</Badge>}
            <CustomerBlockBadge blockLevel={customer.block_level} blockReason={customer.block_reason} />
            {customer.legacy_restricted_at != null && <StatusBadge status='RESTRICTED' />}
            <ReceivablesBadge customerId={customer.id} />
            <LegacyOpenItemsBadge customerId={customer.id} />
            <OverdueInvoicesHint customerId={customer.id} />
            {customer.phone && <span>{t('detail.phoneLabel', { phone: customer.phone })}</span>}
          </div>
        }
        actions={
          <div className='flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:items-end'>
            <div className='flex flex-wrap justify-start gap-2 sm:justify-end'>
              {customer.legacy_restricted_at != null ? (
                <RegistryActionButton
                  variant='outline'
                  className='max-sm:min-h-11'
                  action={liftRestrictionAction}
                  record={customer}
                  runContext={undefined}
                  access={access}
                />
              ) : null}
              <CustomerStartService customer={customer} vehicles={customer.vehicles ?? []} />
              {newSalesOrder}
              <CustomerFreeInvoiceLink customerId={customer.id} />
              <CustomerFileStatement customerId={customer.id} />
              <RegistryActionButton
                variant='secondary'
                className='max-sm:min-h-11'
                action={estimateAction}
                record={customer}
                runContext={{ navigate, openNewEstimate: () => setEstimateOpen(true) }}
                access={access}
              />
              <RegistryActionButton
                variant='outline'
                className='max-sm:min-h-11'
                action={merge}
                record={customer}
                runContext={actionNavigation}
                access={access}
              />
              <AuditHistoryLink record='customer' id={customer.id} />
            </div>
          </div>
        }
      />

      <NewEstimateDialog open={estimateOpen} onOpenChange={setEstimateOpen} prefill={{ customerId: customer.id }} />

      {merge.isAllowed(access) ? <CustomerMergeDialog sourceId={customer.id} {...mergeDialog} /> : null}

      <CustomerReceivablesCredit customerId={customer.id} />

      <OpenBookingRequestsHint matcher={{ email: customer.email, phones: customerPhoneNumbers(customer).map(({ phone }) => phone) }} />

      <CustomerAdvertisingBlock customerId={customer.id} />

      <DunningRecordSection kind='customer' id={customer.id} />

      <RecordTasksCard type='customer' id={customer.id} />

      <div className='grid grid-cols-1 lg:grid-cols-3 gap-6 items-start'>
        {/* Below lg the tabs come first (AUT-2837): orders and history must not sit under the whole card. */}
        <div className='order-2 min-w-0 space-y-6 lg:order-1 lg:col-span-1'>
          <CustomerContactCard customer={customer} />
          {showNotes ? <CustomerNotesCard customerId={customer.id} /> : null}
          <EInvoiceRecipientCard customerId={customer.id} />
          <CustomerGdprCard customer={customer} />
        </div>
        <div className='order-1 min-w-0 lg:order-2 lg:col-span-2'>
          <CustomerDetailTabs customer={customer} />
        </div>
      </div>
    </div>
  )
}
