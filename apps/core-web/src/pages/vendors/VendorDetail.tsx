import { useEffect } from 'react'
import { VendorCreditNotesCard } from '@/features/vendor-credit-notes/VendorCreditNotesCard'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { canManageVendorBank, canUpdateVendor } from '@/features/actions/action-role-predicates'
import { useVendor, useVendorArticles } from '@/api/vendors'
import { VendorArticlesTab } from './articles/VendorArticlesTab'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getErrorMessage } from '@/lib/error-utils'
import { PageHeader } from '@/components/layout/PageHeader'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { VendorAddressCard } from './VendorAddressCard'
import { VendorDetailActions } from './VendorDetailActions'
import { VendorMoreMenu } from './VendorMoreMenu'
import { useVendorDeleteFromDetail } from './useVendorDeleteFromDetail'
import { VendorBankCard } from './VendorBankCard'
import { VendorOrderingCard } from './VendorOrderingCard'
import { VendorHistoryCard } from './VendorHistoryCard'
import { VendorUnsavedGuard } from './VendorUnsavedGuard'
import { VendorPaymentTermsCard } from './VendorPaymentTermsCard'
import { VendorCostTypeCard } from './VendorCostTypeCard'
import { VendorSaveBar } from './VendorSaveBar'
import { VendorHeaderSummary } from './VendorHeaderSummary'
import { VendorInactiveBadge } from './VendorStatusControls'
import {
  VendorBrandsTab,
  VendorContactCard,
  type VendorDetailResponse,
} from './vendor-detail-tabs'
import { orderingTab } from './order-setup/ordering-tab'
import { VendorOpenOrdersTab } from './vendor-open-orders-tab'
import { useVendorDetailActions } from './useVendorDetailActions'
import { useVendorTabChange } from './vendor-url-state'
import { VendorInvoicesTab, VendorPayablesSummary } from './vendor-invoices-tab'

function VendorMessage({ children, backLabel }: { children: string; backLabel?: string }) {
  return (
    <Empty>
      <EmptyDescription>{children}</EmptyDescription>
      {backLabel ? (
        <Button variant='outline' className='max-sm:min-h-11' asChild>
          <Link to='/vendors'>{backLabel}</Link>
        </Button>
      ) : null}
    </Empty>
  )
}

/** Stable, so the Cmd+K rows are not registered anew on every render. */
const NO_ARTICLES: NonNullable<ReturnType<typeof useVendorArticles>['data']> = []

export default function VendorDetail() {
  const { t } = useTranslation(['finance', 'common'])
  const access = useAccess()
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const { id } = useParams<{ id: string }>()
  const { data: vendor, isLoading, error } = useVendor<VendorDetailResponse>(id ?? '')
  const { data: articles = NO_ARTICLES, isLoading: isLoadingArticles } = useVendorArticles(vendor?.id)
  const canEdit = canUpdateVendor(access)
  const deleteVendor = useVendorDeleteFromDetail()
  const [searchParams] = useSearchParams()
  const changeTab = useVendorTabChange()
  const { setActive, brandIds, saveField, saveContacts, changeBrands, isUpdating, failures, retryField, dismissField } = useVendorDetailActions(vendor)

  if (isLoading) {
    return <DetailSkeleton label={t('vendors.detail.loading', { ns: 'finance' })} />
  }
  if (error) {
    return <VendorMessage backLabel={t('vendors.detail.backToList', { ns: 'finance' })}>{t('vendors.detail.loadFailed', { ns: 'finance', message: getErrorMessage(error) })}</VendorMessage>
  }
  if (!vendor) {
    return (
      <VendorMessage backLabel={t('vendors.detail.backToList', { ns: 'finance' })}>
        {t('vendors.detail.notFound', { ns: 'finance' })}
      </VendorMessage>
    )
  }

  const isInactive = vendor.is_active === false
  const ordering = orderingTab(vendor, access, searchParams, t('orderSetup.tab', { ns: 'finance' }))

  return (
    <VendorUnsavedGuard key={vendor.id}>
      <VendorSaveBar>
        <PageHeader
          leading={
            <Button variant='ghost' size='icon' className='max-sm:min-h-11 max-sm:min-w-11' asChild>
              <Link to='/vendors' aria-label={t('vendors.detail.backAria', { ns: 'finance' })}>
                <ArrowLeft className='h-4 w-4' />
              </Link>
            </Button>
          }
          title={vendor.name}
          description={
            <span className='inline-flex flex-wrap items-center gap-2'>
              <VendorHeaderSummary vendor={vendor} />
              <VendorInactiveBadge isInactive={isInactive} />
            </span>
          }
          actions={
            <>
              <VendorDetailActions
                vendorId={vendor.id}
                isInactive={isInactive}
                isUpdating={isUpdating}
                onSetActive={(isActive) => void setActive(isActive)}
              />
              <VendorMoreMenu
                vendorId={vendor.id}
                vendorName={vendor.name}
                linkedRecordsCount={vendor.linked_records_count ?? 0}
                onDelete={deleteVendor}
              />
            </>
          }
        />

        <div className='grid grid-cols-1 lg:grid-cols-3 gap-6 items-start'>
          <div className='min-w-0 space-y-6 lg:col-span-1'>
            <VendorPayablesSummary vendorId={vendor.id} />
            <VendorCreditNotesCard vendorId={vendor.id} vendorName={vendor.name} />
            <VendorContactCard
              vendor={vendor}
              canEdit={canEdit}
              onSaveField={saveField}
              onSaveContacts={saveContacts}
              failures={failures}
              onRetryField={retryField}
              onDismissField={dismissField}
            />
            <VendorAddressCard
              key={`address:${vendor.id}`}
              vendor={vendor}
              canEdit={canEdit}
            />
            <VendorOrderingCard key={`ordering:${vendor.id}`} vendor={vendor} canEdit={canEdit} />
            <VendorBankCard key={`bank:${vendor.id}`} vendor={vendor} canEdit={canManageVendorBank(access)} />
            <VendorPaymentTermsCard
              key={`${vendor.id}:${vendor.payment_term_days}:${vendor.skonto_days}:${vendor.skonto_percent}`}
              vendor={vendor}
              canEdit={canEdit}
            />
            <VendorCostTypeCard
              key={`cost-type:${vendor.id}:${vendor.default_cost_type}`}
              vendor={vendor}
              canEdit={canEdit}
            />
            <VendorHistoryCard vendorId={vendor.id} />
          </div>

          <div className='min-w-0 lg:col-span-2'>
            <Tabs key={ordering.tabsKey} value={ordering.activeTab} onValueChange={changeTab}>
              <TabsList className='max-w-full justify-start overflow-x-auto'>
                <TabsTrigger value='orders'>{t('vendors.detail.tabs.activeOrders', { ns: 'finance' })}</TabsTrigger>
                <TabsTrigger value='invoices'>{t('vendors.detail.tabs.invoiceHistory', { ns: 'finance' })}</TabsTrigger>
                <TabsTrigger value='brands'>{t('vendors.detail.tabs.supportedBrands', { ns: 'finance' })}</TabsTrigger>
                <TabsTrigger value='articles'>{t('vendors.detail.tabs.vendorArticles', { ns: 'finance' })}</TabsTrigger>
                {ordering.trigger}
              </TabsList>

              <TabsContent value='orders' className='mt-4'>
                <VendorOpenOrdersTab vendorId={vendor.id} />
              </TabsContent>
              <TabsContent value='invoices' className='mt-4'>
                <VendorInvoicesTab vendorId={vendor.id} />
              </TabsContent>
              <TabsContent value='brands' className='mt-4'>
                <VendorBrandsTab vendor={vendor} canEdit={canEdit} brandIds={brandIds} isUpdating={isUpdating} onChange={changeBrands} />
              </TabsContent>
              <TabsContent value='articles' className='mt-4'>
                <VendorArticlesTab vendorId={vendor.id} articles={articles} isLoading={isLoadingArticles} />
              </TabsContent>
              {ordering.content}
            </Tabs>
          </div>
        </div>
      </VendorSaveBar>
    </VendorUnsavedGuard>
  )
}
