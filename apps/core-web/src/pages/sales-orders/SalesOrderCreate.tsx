import { useState, useEffect } from 'react'
import type { UseFieldArrayReturn, UseFormReturn } from 'react-hook-form'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useForm, useFieldArray } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import { useCustomer } from '@/api/customers'
import { ArrowLeft, Trash2 } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import type { Customer, InventoryItem } from '@/api/types'
import { PageHeader } from '@/components/layout/PageHeader'
import {
  calculateOrderDiscount,
  calculateOrderSubtotal,
  calculateOrderTotal,
  getLineErrors,
  lineDiscountPayload,
  lineNetAmount,
  type SalesOrderForm,
} from './sales-order-form'
import { SalesOrderItemSearch } from './SalesOrderItemSearch'
import { SalesOrderStockBadge } from './SalesOrderStockBadge'
import { useSalesOrderDraft } from './useSalesOrderDraft'
import { useSalesOrderCreateGuards } from './useSalesOrderCreateGuards'

type Lines = UseFieldArrayReturn<SalesOrderForm, 'items'>

function LineRow({
  form,
  index,
  remove,
  available,
}: {
  form: UseFormReturn<SalesOrderForm>
  index: number
  remove: (index: number) => void
  /** Available stock of the picked part at the active site; unset for free-text lines. */
  available?: number
}) {
  const { t } = useTranslation('sales')
  const description = String(form.watch(`items.${index}.description`) ?? '').trim()
  const errors = getLineErrors(form.watch(`items.${index}`))
  const fieldError = (key: keyof typeof errors) =>
    errors[key] ? (
      <p role="alert" className="mt-1 text-xs text-destructive">
        {t(`orders.create.errors.${errors[key]}`)}
      </p>
    ) : null
  const label = description
    ? t('orders.create.lineNamed', { description, index: index + 1 })
    : t('orders.create.lineLabel', { index: index + 1 })

  return (
    <TableRow>
      <TableCell className="text-muted-foreground">{index + 1}</TableCell>
      <TableCell>
        <FormField control={form.control} name={`items.${index}.description`} render={({ field }) => (
            <>
              <Input {...field} aria-invalid={Boolean(errors.description)} />
              {fieldError('description')}
              {available === undefined ? null : <SalesOrderStockBadge available={available} />}
            </>
          )}
        />
      </TableCell>
      <TableCell>
        <FormField
          control={form.control}
          name={`items.${index}.quantity`}
          render={({ field }) => (
            <>
              <Input type="number" min="0.001" step="any" {...field} aria-invalid={Boolean(errors.quantity)} />
              {fieldError('quantity')}
            </>
          )}
        />
      </TableCell>
      <TableCell>
        <FormField
          control={form.control}
          name={`items.${index}.unit_price`}
          render={({ field }) => (
            <>
              <Input type="number" step="0.01" min="0" {...field} aria-invalid={Boolean(errors.unit_price)} />
              {fieldError('unit_price')}
            </>
          )}
        />
      </TableCell>
      <TableCell>
        <div className="flex gap-1">
          <FormField
            control={form.control}
            name={`items.${index}.line_discount_value`}
            render={({ field }) => (
              <Input
                type="number"
                step="0.01"
                min="0"
                className="min-w-16"
                {...field}
                value={field.value ?? ''}
                aria-label={t('orders.create.discountValueAria', { index: index + 1 })}
                aria-invalid={Boolean(errors.discount)}
              />
            )}
          />
          <FormField
            control={form.control}
            name={`items.${index}.line_discount_type`}
            render={({ field }) => (
              <select
                className={`${mobileNativeSelectClass} min-h-11`}
                value={field.value ?? 'PERCENTAGE'}
                onChange={field.onChange}
                aria-label={t('orders.create.discountTypeAria', { index: index + 1 })}
              >
                <option value="PERCENTAGE">{t('orders.create.discountType.PERCENTAGE')}</option>
                <option value="FLAT_AMOUNT">{t('orders.create.discountType.FLAT_AMOUNT')}</option>
              </select>
            )}
          />
        </div>
        {fieldError('discount')}
      </TableCell>
      <TableCell className="font-medium">{formatCurrency(lineNetAmount(form.watch(`items.${index}`)))}</TableCell>
      <TableCell>
        <Button
          variant="ghost"
          size="icon"
          className="text-destructive"
          aria-label={t('orders.create.removeLineAria', { label })}
          onClick={() => remove(index)}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </TableCell>
    </TableRow>
  )
}

/** Line items of the new sales order: part search, editable rows and the running total. */
export function SalesOrderLinesCard({ form, lines }: { form: UseFormReturn<SalesOrderForm>; lines: Lines }) {
  const { t } = useTranslation('sales')
  const { fields, append, remove } = lines
  const watchedItems = form.watch('items')
  const currentTotal = calculateOrderTotal(watchedItems)
  const discountTotal = calculateOrderDiscount(watchedItems)

  const [stock, setStock] = useState<Record<string, number>>({})

  const addItem = (item: InventoryItem) => {
    setStock((prev) => ({ ...prev, [item.id]: Number(item.quantity_available ?? 0) }))
    append({
      catalog_item_id: item.id,
      description: `${item.sku} - ${item.name}`,
      quantity: 1,
      unit_price: Number(item.price),
      line_discount_type: 'PERCENTAGE',
      line_discount_value: '',
    })
  }

  const addFreeLine = (description: string) =>
    append(
      { description, quantity: 1, unit_price: 0 },
      { focusName: `items.${fields.length}.unit_price` },
    )

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>{t('orders.create.lineItems')}</CardTitle>
        <SalesOrderItemSearch onPick={addItem} onPickFree={addFreeLine} />
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[50px]">{t('orders.create.rowNumber')}</TableHead>
              <TableHead className="w-[40%]">{t('orders.create.columns.description')}</TableHead>
              <TableHead className="w-[15%]">{t('orders.create.columns.qty')}</TableHead>
              <TableHead className="w-[15%]">{t('orders.create.columns.price')}</TableHead>
              <TableHead className="w-[15%]">{t('orders.create.columns.discount')}</TableHead>
              <TableHead className="w-[15%]">{t('orders.create.columns.total')}</TableHead>
              <TableHead className="w-[50px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {fields.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                  {t('orders.create.noItemsAddItem')}
                </TableCell>
              </TableRow>
            ) : (
              fields.map((item, index) => (
                <LineRow
                  key={item.id}
                  form={form}
                  index={index}
                  remove={remove}
                  available={item.catalog_item_id ? stock[item.catalog_item_id] : undefined}
                />
              ))
            )}
          </TableBody>
        </Table>
        {discountTotal > 0 && (
          <dl className="px-4 pt-3 space-y-1 text-sm text-muted-foreground border-t bg-muted/50">
            <div className="flex justify-end gap-4">
              <dt>{t('orders.create.subtotal')}</dt>
              <dd>{formatCurrency(calculateOrderSubtotal(watchedItems))}</dd>
            </div>
            <div className="flex justify-end gap-4" data-testid="sales-order-discount-total">
              <dt>{t('orders.create.discountTotal')}</dt>
              <dd>−{formatCurrency(discountTotal)}</dd>
            </div>
          </dl>
        )}
        <div className="p-4 flex justify-end items-center gap-4 border-t bg-muted/50">
          <span className="text-muted-foreground font-medium">{t('orders.create.totalAmount')}</span>
          <span className="text-2xl font-bold">{formatCurrency(currentTotal)}</span>
        </div>
      </CardContent>
    </Card>
  )
}

export function toSalesOrderPayload(data: SalesOrderForm) {
  return {
    customer_id: data.customer_id,
    notes: data.notes,
    items: data.items.map(({ order_item_id, line_discount_type, line_discount_value, ...item }) => ({
      ...item,
      ...(order_item_id ? { id: order_item_id } : {}),
      quantity: Number(item.quantity),
      unit_price: Number(item.unit_price),
      ...(item.tax_rate === undefined ? {} : { tax_rate: Number(item.tax_rate) }),
      ...lineDiscountPayload({ ...item, line_discount_type, line_discount_value }),
    })),
  }
}

export default function SalesOrderCreate() {
  const { t } = useTranslation('sales')
  useEffect(() => {
    void ensureNamespaceLoaded('sales')
  }, [])
  const [searchParams] = useSearchParams()
  const preselectedCustomerId = searchParams.get('customerId')
  const legacyDocNo = searchParams.get('legacyDocNo')
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)
  const { data: preselectedCustomer } = useCustomer(preselectedCustomerId || '')

  const form = useForm<SalesOrderForm>({
    defaultValues: {
      customer_id: '',
      notes: legacyDocNo ? t('legacyHistory.correctionNote', { ns: 'common', number: legacyDocNo }) : '',
      items: [],
    },
  })
  const lines = useFieldArray({ control: form.control, name: 'items' })
  const { saveStatus, finish, hasUnsavedEntries } = useSalesOrderDraft(form, toSalesOrderPayload)
  const { customerFieldRef, done: handleDone, navigate, leaveDialog } = useSalesOrderCreateGuards(
    form,
    finish,
    hasUnsavedEntries,
  )

  useEffect(() => {
    if (preselectedCustomer) {
      setSelectedCustomer(preselectedCustomer)
      form.setValue('customer_id', preselectedCustomer.id, { shouldDirty: true })
    }
  }, [preselectedCustomer, form])

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        leading={
          <Button variant="ghost" size="icon" className="max-sm:min-h-11 max-sm:min-w-11" asChild>
            <button aria-label={t('orders.create.backAria')} onClick={() => navigate(-1)}>
              <ArrowLeft className="h-4 w-4" />
            </button>
          </Button>
        }
        title={t('orders.create.title')}
        description={t('orders.create.description')}
        actions={<DocumentSaveIndicator status={saveStatus} />}
      />

      <Form {...form}>
        <form onSubmit={(event) => event.preventDefault()} className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('orders.create.customerDetails')}</CardTitle>
            </CardHeader>
            <CardContent>
              <FormField
                control={form.control}
                name="customer_id"
                render={({ field }) => (
                  <FormItem className="flex flex-col">
                    <FormLabel>
                      {t('orders.create.selectCustomer')} <span className="text-destructive" aria-hidden="true">*</span>
                    </FormLabel>
                    <div ref={customerFieldRef}>
                      <FormControl>
                        <CustomerSearch
                          value={selectedCustomer}
                          onChange={(customer) => {
                            setSelectedCustomer(customer)
                            field.onChange(customer?.id ?? '')
                            form.clearErrors('customer_id')
                          }}
                        />
                      </FormControl>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="mt-4">
                <FormField
                  control={form.control}
                  name="notes"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('orders.create.internalNotes')}</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder={t('orders.detail.notesPlaceholder')} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </CardContent>
          </Card>

          <SalesOrderLinesCard form={form} lines={lines} />

          <div className="flex justify-end gap-4">
            <Button type="button" variant="outline" onClick={() => navigate('/sales-orders')}>
              {t('shared.cancel')}
            </Button>
            <Button type="button" size="lg" onClick={handleDone}>
              {t('orders.create.done')}
            </Button>
          </div>
        </form>
      </Form>
      {leaveDialog}
    </div>
  )
}
