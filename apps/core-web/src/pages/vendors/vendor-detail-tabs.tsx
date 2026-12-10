import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Mail, Tags } from 'lucide-react'
import { BrandMultiSelect } from '@/components/BrandMultiSelect'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { FieldSaveFailures } from '@/features/interaction/use-optimistic-field-save'
import { StatusBadge } from '@/components/status/StatusBadge'
import { DataTableRowDetailLink } from '@/components/data-table/data-table-row-link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCurrency } from '@/lib/utils'
import { parseLocalDate } from '@/lib/date-utils'
import { formatDate } from '@/lib/format'
import { describeVendorEmailError, vendorEmailSchema } from './vendor-email-field'
import type { PurchaseInvoiceStatus, PurchaseOrderStatus, Vendor } from '@/api/types'
import type { useVendorArticles } from '@/api/vendors'
import { VENDOR_ACCOUNT_NUMBER_MAX_LENGTH, VENDOR_NAME_MAX_LENGTH, vendorTextSchema } from './vendor-fields'

export type VendorPurchaseOrderSummary = {
  id: string
  order_number: string
  status: PurchaseOrderStatus
  createdAt: string
  items?: Array<{ quantity: string | number; unit_cost: string | number }>
}

export type VendorPurchaseInvoiceSummary = {
  id: string
  invoice_number?: string | null
  vendor_invoice_number: string
  status: PurchaseInvoiceStatus
  invoice_date: string
  total_amount: string | number
}

export type VendorDetailResponse = Vendor & {
  purchase_orders?: VendorPurchaseOrderSummary[]
  purchase_invoices?: VendorPurchaseInvoiceSummary[]
}

type VendorArticle = NonNullable<ReturnType<typeof useVendorArticles>['data']>[number]

export function toNumber(value: string | number | null | undefined) {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function getPurchaseOrderTotal(order: VendorPurchaseOrderSummary) {
  return (order.items ?? []).reduce((sum, item) => sum + toNumber(item.quantity) * toNumber(item.unit_cost), 0)
}

function useDateLabel() {
  const { t } = useTranslation(['finance', 'common'])
  return (value: string) => {
    const date = parseLocalDate(value)
    return date ? formatDate(date) : t('placeholders.missing', { ns: 'common' })
  }
}

function MissingValue() {
  const { t } = useTranslation(['finance', 'common'])
  return <>{t('placeholders.missing', { ns: 'common' })}</>
}

function EmptyRow({ colSpan, children }: { colSpan: number; children: string }) {
  return (
    <TableRow>
      <TableCell colSpan={colSpan} className='text-center py-4 text-muted-foreground'>
        {children}
      </TableCell>
    </TableRow>
  )
}

type VendorField = 'name' | 'email' | 'account_number'

export function VendorContactCard({
  vendor,
  onSaveField,
  failures,
  onRetryField,
  onDismissField,
  canEdit,
}: {
  vendor: Vendor
  canEdit: boolean
  onSaveField: (field: VendorField, value: string) => Promise<void> | void
  failures: Array<{ field: VendorField; value: string }>
  onRetryField: (failure: { field: VendorField; value: string }) => void
  onDismissField: (field: VendorField) => void
}) {
  const { t } = useTranslation(['finance', 'common'])
  const nameSchema = vendorTextSchema(VENDOR_NAME_MAX_LENGTH, {
    required: t('vendors.dialog.errors.nameRequired', { ns: 'finance' }),
    tooLong: t('vendors.dialog.errors.nameTooLong', { ns: 'finance', max: VENDOR_NAME_MAX_LENGTH }),
  })
  const accountNumberSchema = vendorTextSchema(VENDOR_ACCOUNT_NUMBER_MAX_LENGTH, {
    required: t('vendors.dialog.errors.accountNumberRequired', { ns: 'finance' }),
    tooLong: t('vendors.dialog.errors.accountNumberTooLong', { ns: 'finance', max: VENDOR_ACCOUNT_NUMBER_MAX_LENGTH }),
  })
  const emailInvalid = t('vendors.detail.emailInvalid', { ns: 'finance' })
  const emailSchema = useMemo(() => vendorEmailSchema(emailInvalid), [emailInvalid])
  const describeEmailError = useMemo(() => describeVendorEmailError(emailInvalid), [emailInvalid])

  return (
    <Card className='lg:col-span-1'>
      <CardHeader>
        <CardTitle className='text-base font-semibold'>{t('vendors.detail.contactInformation', { ns: 'finance' })}</CardTitle>
      </CardHeader>
      <CardContent className='space-y-4'>
        <FieldSaveFailures
          failures={failures}
          message={(field) =>
            t('vendors.detail.fieldSaveFailed', {
              ns: 'finance',
              record: vendor.name,
              field: t(`vendors.detail.fieldLabels.${field}`, { ns: 'finance' }),
            })
          }
          onRetry={onRetryField}
          onDismiss={onDismissField}
        />
        <div>
          <div className='text-xs text-muted-foreground mb-1'>{t('vendors.detail.vendorName', { ns: 'finance' })}</div>
          <InlineEdit
            value={vendor.name}
            onSave={(nextValue) => onSaveField('name', nextValue)}
            schema={nameSchema}
            maxLength={VENDOR_NAME_MAX_LENGTH}
            placeholder={t('vendors.detail.vendorNamePlaceholder', { ns: 'finance' })}
            emptyText={t('vendors.detail.addVendorName', { ns: 'finance' })}
            ariaLabel={t('vendors.detail.vendorNameAria', { ns: 'finance' })}
            readOnly={!canEdit}
          />
        </div>
        <div className='flex items-center gap-2'>
          <Mail className='h-4 w-4 text-muted-foreground' />
          <InlineEdit
            value={vendor.email}
            onSave={(nextValue) => onSaveField('email', nextValue)}
            schema={emailSchema}
            describeSaveError={describeEmailError}
            placeholder={t('vendors.detail.emailPlaceholder', { ns: 'finance' })}
            emptyText={t('vendors.detail.addEmail', { ns: 'finance' })}
            ariaLabel={t('vendors.detail.vendorEmailAria', { ns: 'finance' })}
            readOnly={!canEdit}
          />
        </div>
        <div className='pt-2 border-t'>
          <span className='text-sm font-medium'>{t('vendors.detail.accountNumberLabel', { ns: 'finance' })}</span>
          <div className='mt-1'>
            <InlineEdit
              value={vendor.account_number}
              onSave={(nextValue) => onSaveField('account_number', nextValue)}
              schema={accountNumberSchema}
              maxLength={VENDOR_ACCOUNT_NUMBER_MAX_LENGTH}
              placeholder={t('vendors.detail.accountNumberPlaceholder', { ns: 'finance' })}
              emptyText={t('vendors.detail.addAccountNumber', { ns: 'finance' })}
              ariaLabel={t('vendors.detail.accountNumberAria', { ns: 'finance' })}
              readOnly={!canEdit}
            />
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// Stretched link: the ::after layer covers the whole (relative) row, so the full row is clickable.
const LINK_CLASS = 'min-h-11 min-w-11 after:absolute after:inset-0 after:content-[""]'

function OrderRow({ order }: { order: VendorPurchaseOrderSummary }) {
  const { t } = useTranslation(['finance', 'common'])
  const dateLabel = useDateLabel()

  return (
    <TableRow className='relative hover:bg-accent/50'>
      <TableCell className='font-medium'>
        <DataTableRowDetailLink
          href={`/purchase-orders/${order.id}`}
          accessibleName={t('vendors.detail.openOrderAria', { ns: 'finance', number: order.order_number })}
          className={LINK_CLASS}
        >
          {order.order_number}
        </DataTableRowDetailLink>
      </TableCell>
      <TableCell>{dateLabel(order.createdAt)}</TableCell>
      <TableCell><StatusBadge status={order.status} /></TableCell>
      <TableCell className='text-right'>{formatCurrency(getPurchaseOrderTotal(order))}</TableCell>
    </TableRow>
  )
}

export function VendorOrdersTab({ orders }: { orders: VendorPurchaseOrderSummary[] }) {
  const { t } = useTranslation(['finance', 'common'])

  return (
    <Card>
      <CardContent className='p-0'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.orderNumber', { ns: 'finance' })}</TableHead>
              <TableHead>{t('columns.date', { ns: 'finance' })}</TableHead>
              <TableHead>{t('columns.status', { ns: 'finance' })}</TableHead>
              <TableHead className='text-right'>{t('columns.total', { ns: 'finance' })}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((order) => (
              <OrderRow key={order.id} order={order} />
            ))}
            {orders.length === 0 && <EmptyRow colSpan={4}>{t('vendors.detail.noActiveOrders', { ns: 'finance' })}</EmptyRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

export function VendorInvoicesTab({ invoices }: { invoices: VendorPurchaseInvoiceSummary[] }) {
  const { t } = useTranslation(['finance', 'common'])
  const dateLabel = useDateLabel()

  return (
    <Card>
      <CardContent className='p-0'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.invoiceNumber', { ns: 'finance' })}</TableHead>
              <TableHead>{t('columns.date', { ns: 'finance' })}</TableHead>
              <TableHead>{t('columns.status', { ns: 'finance' })}</TableHead>
              <TableHead className='text-right'>{t('columns.total', { ns: 'finance' })}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {invoices.map((invoice) => {
              const number = invoice.invoice_number || invoice.vendor_invoice_number || t('vendors.detail.draftShort', { ns: 'finance' })
              return (
                <TableRow key={invoice.id} className='relative hover:bg-accent/50'>
                  <TableCell className='font-medium'>
                    <DataTableRowDetailLink
                      href={`/purchase-bills/${invoice.id}`}
                      accessibleName={t('vendors.detail.openInvoiceAria', { ns: 'finance', number })}
                      className={LINK_CLASS}
                    >
                      {number}
                    </DataTableRowDetailLink>
                  </TableCell>
                  <TableCell>{dateLabel(invoice.invoice_date)}</TableCell>
                  <TableCell><StatusBadge status={invoice.status} /></TableCell>
                  <TableCell className='text-right'>{formatCurrency(toNumber(invoice.total_amount))}</TableCell>
                </TableRow>
              )
            })}
            {invoices.length === 0 && <EmptyRow colSpan={4}>{t('vendors.detail.noPurchaseInvoices', { ns: 'finance' })}</EmptyRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

export function VendorBrandsTab({
  vendor,
  brandIds,
  isUpdating,
  onChange,
  canEdit,
}: {
  vendor: Vendor
  canEdit: boolean
  brandIds: number[]
  isUpdating: boolean
  onChange: (brandIds: number[]) => Promise<void>
}) {
  const { t } = useTranslation(['finance', 'common'])

  return (
    <Card>
      <CardHeader className='pb-3'>
        <CardTitle className='text-base font-semibold flex items-center gap-2'>
          <Tags className='h-4 w-4' />
          {t('vendors.detail.tabs.supportedBrands', { ns: 'finance' })}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <BrandMultiSelect
          value={brandIds}
          onChange={onChange}
          isUpdating={isUpdating}
          disabled={!canEdit}
          ariaLabel={t('vendors.detail.brandsAria', { ns: 'finance', name: vendor.name })}
        />
        <p className='text-xs text-muted-foreground mt-3'>{t('vendors.detail.brandsHint', { ns: 'finance' })}</p>
      </CardContent>
    </Card>
  )
}

function Amount({ value }: { value: string | number | null | undefined }) {
  return value != null ? <>{formatCurrency(toNumber(value))}</> : <MissingValue />
}

function ArticleRow({ article }: { article: VendorArticle }) {
  return (
    <TableRow>
      <TableCell className='font-mono font-medium text-xs'>{article.vendor_article_no}</TableCell>
      <TableCell>
        {article.catalog_item ? (
          <div className='flex items-center gap-2'>
            <span className='font-medium'>{article.catalog_item.name}</span>
            <span className='text-xs text-muted-foreground font-mono'>({article.catalog_item.sku})</span>
          </div>
        ) : (
          <MissingValue />
        )}
      </TableCell>
      <TableCell className='text-right'>
        <Amount value={article.last_cost} />
      </TableCell>
      <TableCell className='text-right'>
        <Amount value={article.last_rrp} />
      </TableCell>
    </TableRow>
  )
}

function ArticleRows({ articles, isLoading }: { articles: VendorArticle[]; isLoading: boolean }) {
  const { t } = useTranslation(['finance', 'common'])

  if (isLoading) return <EmptyRow colSpan={4}>{t('vendors.detail.loadingArticles', { ns: 'finance' })}</EmptyRow>
  if (articles.length === 0) return <EmptyRow colSpan={4}>{t('vendors.detail.noVendorArticles', { ns: 'finance' })}</EmptyRow>
  return articles.map((article) => <ArticleRow key={article.id} article={article} />)
}

export function VendorArticlesTab({ articles, isLoading }: { articles: VendorArticle[]; isLoading: boolean }) {
  const { t } = useTranslation(['finance', 'common'])

  return (
    <Card>
      <CardContent className='p-0'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.vendorArticleNo', { ns: 'finance' })}</TableHead>
              <TableHead>{t('columns.catalogItem', { ns: 'finance' })}</TableHead>
              <TableHead className='text-right'>{t('columns.lastCost', { ns: 'finance' })}</TableHead>
              <TableHead className='text-right'>{t('columns.lastRrp', { ns: 'finance' })}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <ArticleRows articles={articles} isLoading={isLoading} />
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}
