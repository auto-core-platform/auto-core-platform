import { useState, useEffect, useMemo } from 'react'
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
import { ensureNamespaceLoaded } from '@/lib/i18n'
import type { Customer, InventoryItem, SalesOrderItem } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createSalesOrderLineReleasePicksAction } from '@/features/actions/sales-order-row-actions'
import { PageHeader } from '@/components/layout/PageHeader'
import { calculateOrderTotal, getLineErrors, type SalesOrderForm } from './sales-order-form'
import { SalesOrderItemSearch } from './SalesOrderItemSearch'
import { SalesOrderStockBadge } from './SalesOrderStockBadge'
import { useSalesOrderDraft } from './useSalesOrderDraft'
import { useSalesOrderCreateGuards } from './useSalesOrderCreateGuards'

type Lines = UseFieldArrayReturn<SalesOrderForm, 'items'>

/** Detail-page extras of the lines card: stock already picked per stored line and the per-line reset. */
export type SalesOrderLinePicks = {
  storedItems: Record<string, SalesOrderItem>
  onReleaseLine?: (itemId: string) => void
}

function PickedCell({ itemId, picks }: { itemId?: string; picks: SalesOrderLinePicks }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const releaseAction = useMemo(() => createSalesOrderLineReleasePicksAction(t), [t])
  const { onReleaseLine } = picks
  const releaseContext = useMemo(() => (onReleaseLine ? { onReleaseLine } : null), [onReleaseLine])
  const item = itemId ? picks.storedItems[itemId] : undefined

  return (
    <TableCell>
      <span className="inline-flex items-center gap-1">
        <span data-testid={itemId ? `sales-order-picked-${itemId}` : undefined}>
          {Number(item?.picked_quantity ?? 0)}
        </span>
        {releaseContext && item && (
          <RegistryActionButton
            action={releaseAction}
            record={item}
            runContext={releaseContext}
            access={access}
            variant="ghost"
            size="icon"
            label=""
            iconClassName="mr-0"
            className="min-h-11 min-w-11"
            aria-label={t('orders.detail.releaseLinePicks')}
          />
        )}
      </span>
    </TableCell>
  )
}

function LineRow({
  form,
  index,
  remove,
  picks,
  available,
}: {
  form: UseFormReturn<SalesOrderForm>
  index: number
  remove: (index: number) => void
  picks?: SalesOrderLinePicks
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

  const fieldLabel = (column: 'description' | 'qty' | 'price') =>
    t('orders.create.fieldAria', { field: t(`orders.create.columns.${column}`), label })

  return (
    <TableRow>
      <TableCell className="text-muted-foreground">{index + 1}</TableCell>
      <TableCell>
        <FormField control={form.control} name={`items.${index}.description`} render={({ field }) => (
            <>
              <Input className="min-w-40" {...field} aria-label={fieldLabel('description')} aria-invalid={Boolean(errors.description)} />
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
              <Input className="min-w-20" type="number" min="0.001" step="any" {...field} aria-label={fieldLabel('qty')} aria-invalid={Boolean(errors.quantity)} />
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
              <Input className="min-w-24" type="number" step="0.01" min="0" {...field} aria-label={fieldLabel('price')} aria-invalid={Boolean(errors.unit_price)} />
              {fieldError('unit_price')}
            </>
          )}
        />
      </TableCell>
      {picks && <PickedCell itemId={form.watch(`items.${index}.order_item_id`)} picks={picks} />}
      <TableCell className="font-medium">
        {formatCurrency(
          Number(form.watch(`items.${index}.quantity`)) * Number(form.watch(`items.${index}.unit_price`)),
        )}
      </TableCell>
      <TableCell>
        <Button
          variant="ghost"
          size="icon"
          className="text-destructive max-sm:min-h-11 max-sm:min-w-11"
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
export function SalesOrderLinesCard({
  form,
  lines,
  picks,
}: {
  form: UseFormReturn<SalesOrderForm>
  lines: Lines
  picks?: SalesOrderLinePicks
}) {
  const { t } = useTranslation('sales')
  const { fields, append, remove } = lines
  const currentTotal = calculateOrderTotal(form.watch('items'))

  const [stock, setStock] = useState<Record<string, number>>({})

  const addItem = (item: InventoryItem) => {
    setStock((prev) => ({ ...prev, [item.id]: Number(item.quantity_available ?? 0) }))
    append({
      catalog_item_id: item.id,
      description: `${item.sku} - ${item.name}`,
      quantity: 1,
      unit_price: Number(item.price),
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
              {picks && <TableHead>{t('orders.detail.columns.picked')}</TableHead>}
              <TableHead className="w-[15%]">{t('orders.create.columns.total')}</TableHead>
              <TableHead className="w-[50px]">
                <span className="sr-only">{t('orders.create.columns.actions')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {fields.length === 0 ? (
              <TableRow>
                <TableCell colSpan={picks ? 7 : 6} className="text-center py-8 text-muted-foreground">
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
                  picks={picks}
                  available={item.catalog_item_id ? stock[item.catalog_item_id] : undefined}
                />
              ))
            )}
          </TableBody>
        </Table>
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
    items: data.items.map(({ order_item_id, ...item }) => ({
      ...item,
      ...(order_item_id ? { id: order_item_id } : {}),
      quantity: Number(item.quantity),
      unit_price: Number(item.unit_price),
      ...(item.tax_rate === undefined ? {} : { tax_rate: Number(item.tax_rate) }),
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
