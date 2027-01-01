import { Fragment, type ReactNode } from 'react'
import { CornerDownRight, Plus, Search, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  CardLabel,
  LINE_DESCRIPTION,
  LINE_DISCOUNT_BELOW,
  LINE_DISCOUNT_LABEL,
  LINE_FIELD,
  LINE_MENU_TRIGGER,
  LINE_NUMBER,
  LINE_NUMBER_INSET,
  LINE_ROW,
  LINE_TEXT,
} from '@/components/document/document-line-layout'
import { DocumentMoreMenu } from '@/components/document/DocumentMoreMenu'
import { PageCard } from '@/components/page/PageCard'
import { PriceNote } from '@/components/parts/PriceNote'
import { InvoiceDiscountField } from '@/components/sales/InvoiceDiscountField'
import { LineDecimalInput } from '@/components/sales/LineDecimalInput'
import { Button } from '@/components/ui/button'
import { DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu'
import { Textarea } from '@/components/ui/textarea'
import type { InvoiceEditorItem } from '@/hooks/useInvoiceEditor'
import type { DraftDiscount } from '@/lib/invoice-discount'
import { draftLineNet } from '@/lib/invoice-draft-money'
import { invoiceLineErrors, invoiceTaxRateInvalid, invoiceTaxRateOptions, invoiceTotalIsNegative } from '@/lib/invoice-line-validation'
import { formatLineDecimal } from '@/lib/line-decimal'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { cn, formatCurrency } from '@/lib/utils'
import { LINE_COLUMNS, LineHeaderRow } from '@/pages/sales-orders/sales-order-line-layout'

type UpdateItem = (index: number, changes: Partial<InvoiceEditorItem>) => void

interface CellProps {
  item: InvoiceEditorItem
  index: number
  onUpdateItem: UpdateItem
}

const fieldId = (index: number, field: string) => `line-${index}-${field}`

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return <p id={id} role="alert" className="mt-1 text-xs text-destructive">{children}</p>
}

/** Part number and where the price comes from, below the description. */
function LineFacts({ item, index, className }: { item: InvoiceEditorItem; index: number; className?: string }) {
  if (!item.sku && !item.price_note) return null
  return (
    <div className={cn('mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground line-table:mt-0', className)}>
      {item.sku ? <p data-testid={`invoice-line-sku-${index}`}>{item.sku}</p> : null}
      <PriceNote {...item.price_note} />
    </div>
  )
}

function DescriptionCell({ item, index, onUpdateItem, onOpenPartSearch }: CellProps & { onOpenPartSearch: (index: number) => void }) {
  const { t } = useTranslation('sales')
  const id = fieldId(index, 'description')
  const hasError = invoiceLineErrors(item).description
  return (
    <div role="cell" className="col-span-3 min-w-0 line-table:col-span-1">
      <CardLabel htmlFor={id}>{t('orders.create.columns.description')}</CardLabel>
      <div className="relative">
        <Textarea
          id={id}
          rows={1}
          data-main-action-shortcut
          value={item.description}
          // One line of text as on the invoice: Enter does nothing here and pasted line breaks become spaces.
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault()
          }}
          onChange={(event) => onUpdateItem(index, { description: event.target.value.replace(/\s*[\r\n]+\s*/g, ' ') })}
          placeholder={t('invoiceEditor.lineItemsTable.descriptionPlaceholder')}
          aria-label={t('orders.create.fieldAria', { field: t('orders.create.columns.description'), label: t('orders.create.lineLabel', { index: index + 1 }) })}
          className={cn(LINE_FIELD, LINE_DESCRIPTION, 'pr-11 line-table:pr-11 line-table:pointer-fine:pr-9')}
          aria-invalid={hasError || undefined}
          aria-describedby={hasError ? `${id}-error` : undefined}
        />
        <Button
          variant="ghost"
          size="icon"
          className={cn(LINE_MENU_TRIGGER, 'absolute right-0 top-0')}
          aria-label={t('invoiceEditor.lineItemsTable.searchPartAria', { index: index + 1 })}
          title={t('invoiceEditor.lineItemsTable.searchPartAria', { index: index + 1 })}
          onClick={() => onOpenPartSearch(index)}
        >
          <Search aria-hidden="true" />
        </Button>
      </div>
      {hasError ? <FieldError id={`${id}-error`}>{t('invoiceEditor.lineItemsTable.errors.description')}</FieldError> : null}
      <LineFacts item={item} index={index} className="line-table:pl-[7px]" />
    </div>
  )
}

function QuantityCell({ item, index, onUpdateItem }: CellProps) {
  const { t } = useTranslation('sales')
  const id = fieldId(index, 'quantity')
  return (
    <div role="cell" className="min-w-0">
      <CardLabel htmlFor={id}>{t('orders.create.columns.qty')}</CardLabel>
      {/* An invoice line has no unit: the number ends where its header ends. */}
      <div className="line-table:-mr-[7px]">
        <LineDecimalInput
          id={id}
          className={cn(LINE_FIELD, LINE_NUMBER)}
          kind="qty"
          aria-label={t('orders.create.fieldAria', { field: t('orders.create.columns.qty'), label: t('orders.create.lineLabel', { index: index + 1 }) })}
          value={item.quantity}
          onValueChange={(value) => onUpdateItem(index, { quantity: Number(value) })}
          error={invoiceLineErrors(item).quantity ? t('invoiceEditor.lineItemsTable.errors.quantity') : null}
        />
      </div>
    </div>
  )
}

function PriceCell({ item, index, onUpdateItem }: CellProps) {
  const { t } = useTranslation('sales')
  const id = fieldId(index, 'price')
  return (
    <div role="cell" className="min-w-0">
      <CardLabel htmlFor={id}>{t('orders.create.columns.price')}</CardLabel>
      <LineDecimalInput
        id={id}
        className={cn(LINE_FIELD, LINE_NUMBER)}
        kind="price"
        aria-label={t('orders.create.fieldAria', { field: t('orders.create.columns.price'), label: t('orders.create.lineLabel', { index: index + 1 }) })}
        value={item.unit_price}
        onValueChange={(value) => onUpdateItem(index, { unit_price: Number(value) })}
      />
    </div>
  )
}

/** On a card with a VAT field the discount shares its row with the total. */
function DiscountCell({ item, index, onUpdateItem, besideTotal }: CellProps & { besideTotal: boolean }) {
  const { t } = useTranslation('sales')
  const id = fieldId(index, 'discount')
  return (
    <div role="cell" className={cn('group/discount min-w-0 line-table:pl-[7px] line-row:pl-0', besideTotal ? 'col-span-2' : 'col-span-3', LINE_DISCOUNT_BELOW)}>
      <CardLabel htmlFor={id} className={LINE_DISCOUNT_LABEL}>{t('orders.create.columns.discount')}</CardLabel>
      <InvoiceDiscountField
        inLine
        id={id}
        type={item.line_discount_type}
        value={item.line_discount_value}
        base={item.quantity * item.unit_price || 0}
        typeLabel={t('invoiceEditor.lineItemsTable.discountTypeAria', { index: index + 1 })}
        valueLabel={t('invoiceEditor.lineItemsTable.discountAria', { index: index + 1 })}
        onChange={({ type, value }) => onUpdateItem(index, { line_discount_type: type, line_discount_value: value })}
      />
    </div>
  )
}

/** VAT rate of one line; shown while the lines have different rates, or one that is not allowed. */
function TaxCell({ item, index, onUpdateItem, allowedTaxRates }: CellProps & { allowedTaxRates: readonly number[] }) {
  const { t } = useTranslation('sales')
  const id = fieldId(index, 'tax')
  const invalid = invoiceTaxRateInvalid(item.tax_rate, allowedTaxRates)
  return (
    <div role="cell" className="min-w-0">
      <CardLabel htmlFor={id}>{t('orders.create.columns.tax')}</CardLabel>
      <select
        id={id}
        className={cn(mobileNativeSelectClass, LINE_FIELD, LINE_NUMBER, 'line-quiet:appearance-none')}
        aria-label={t('orders.create.taxRateAria', { index: index + 1 })}
        value={item.tax_rate}
        onChange={(event) => onUpdateItem(index, { tax_rate: Number(event.target.value) })}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
      >
        {invoiceTaxRateOptions(item.tax_rate, allowedTaxRates).map((rate) => (
          <option key={rate} value={rate} disabled={invoiceTaxRateInvalid(rate, allowedTaxRates)}>{rate} %</option>
        ))}
      </select>
      {invalid ? <FieldError id={`${id}-error`}>{t('invoiceEditor.lineItemsTable.errors.taxRate')}</FieldError> : null}
    </div>
  )
}

function TotalCell({ item, label, className }: { item: InvoiceEditorItem; label: string; className?: string }) {
  return (
    <div role="cell" className={cn('min-w-0 font-medium', LINE_NUMBER, className)}>
      <CardLabel>{label}</CardLabel>
      <div className={cn(LINE_TEXT, 'line-table:justify-end')}>{formatLineDecimal('price', draftLineNet(item))}</div>
    </div>
  )
}

/** "⋯" of a line: its VAT rate and removing it. The last line stays, and the entry says why. */
function LineMenu({ item, index, onUpdateItem, onRemoveItem, allowedTaxRates, isLastLine }: CellProps & { onRemoveItem: (index: number) => void; allowedTaxRates: readonly number[]; isLastLine: boolean }) {
  const { t } = useTranslation('sales')
  return (
    <DocumentMoreMenu
      label={t('orders.detail.lineMenu', { label: t('orders.create.lineLabel', { index: index + 1 }) })}
      triggerClassName={LINE_MENU_TRIGGER}
      entries={[{
        id: `invoice-line-remove-${index}`,
        label: t('orders.create.removeLineAction'),
        icon: Trash2,
        danger: true,
        disabled: isLastLine,
        note: isLastLine ? t('invoiceEditor.lineItemsTable.lastLineHint') : null,
        run: () => onRemoveItem(index),
      }]}
    >
      <DropdownMenuLabel className="text-xs text-muted-foreground">{t('orders.create.columns.tax')}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={String(item.tax_rate)} onValueChange={(rate) => onUpdateItem(index, { tax_rate: Number(rate) })}>
        {allowedTaxRates.map((rate) => (
          <DropdownMenuRadioItem key={rate} value={String(rate)} className="min-h-9 pointer-coarse:min-h-11">{rate} %</DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DocumentMoreMenu>
  )
}

/** AUT-4908: a linked line has no number of its own, it belongs to the line above. */
function LineNumberCell({ index, linked = false }: { index: number; linked?: boolean }) {
  return (
    <span role="cell" className={cn('col-span-2 row-start-1 font-medium text-muted-foreground line-table:col-span-1 line-table:row-start-auto line-table:justify-center line-table:font-normal', LINE_TEXT)}>
      {linked ? <CornerDownRight className="h-4 w-4" aria-hidden="true" /> : index + 1}
    </span>
  )
}

interface InvoiceLineItemsTableProps {
  items: InvoiceEditorItem[]
  /** AUT-4908: core charge, deposit and old-part VAT lines: shown below their part, never edited here. */
  linkedLines?: InvoiceEditorItem[]
  /** Says where linked lines are changed. */
  linkedHint?: string
  allowedTaxRates: readonly number[]
  onUpdateItem: UpdateItem
  onRemoveItem: (index: number) => void
  onOpenPartSearch: (index: number) => void
  onAddItem: () => void
  /** The discount on the whole invoice: it counts for the check that the total is not below zero. */
  globalDiscount?: DraftDiscount | null
  /** The margin scheme states no VAT, so its amounts are not net. */
  isMargin?: boolean
  /** Shows the lines as text (AUT-2380). */
  readOnly?: boolean
  /** Below the lines, e.g. the discount on the whole invoice. */
  children?: ReactNode
}

function EditableLine({ columns, showTax, totalLabel, isLastLine, ...props }: { item: InvoiceEditorItem; index: number; columns: string; totalLabel: string; showTax: boolean; isLastLine: boolean } & Pick<InvoiceLineItemsTableProps, 'allowedTaxRates' | 'onUpdateItem' | 'onRemoveItem' | 'onOpenPartSearch'>) {
  const { item, index, onUpdateItem, allowedTaxRates } = props
  const cell = { item, index, onUpdateItem }
  return (
    <div role="row" className={cn(LINE_ROW, columns)}>
      <LineNumberCell index={index} />
      <DescriptionCell {...cell} onOpenPartSearch={props.onOpenPartSearch} />
      <QuantityCell {...cell} />
      <PriceCell {...cell} />
      <DiscountCell {...cell} besideTotal={showTax} />
      {showTax ? <TaxCell {...cell} allowedTaxRates={allowedTaxRates} /> : null}
      <TotalCell item={item} label={totalLabel} className={showTax ? 'order-3 line-table:order-none' : undefined} />
      <div role="cell" className="col-start-3 row-start-1 justify-self-end line-table:col-start-auto line-table:row-start-auto">
        <LineMenu {...cell} allowedTaxRates={allowedTaxRates} onRemoveItem={props.onRemoveItem} isLastLine={isLastLine} />
      </div>
    </div>
  )
}

function discountText({ line_discount_type: type, line_discount_value: value }: InvoiceEditorItem): string {
  if (!type || !Number(value)) return '–'
  return type === 'PERCENTAGE' ? `−${formatLineDecimal('qty', Number(value))} %` : formatCurrency(-Number(value))
}

function ReadOnlyLine({ item, index, columns, showTax, totalLabel, linked }: { item: InvoiceEditorItem; index: number; columns: string; totalLabel: string; showTax: boolean; linked?: boolean }) {
  const { t } = useTranslation('sales')
  const discount = discountText(item)
  const values: { id: string; label: string; text: string; className?: string }[] = [
    { id: 'qty', label: t('orders.create.columns.qty'), text: formatLineDecimal('qty', item.quantity) },
    { id: 'price', label: t('orders.create.columns.price'), text: formatLineDecimal('price', item.unit_price), className: LINE_NUMBER_INSET },
    { id: 'discount', label: t('orders.create.columns.discount'), text: discount, className: discount === '–' ? 'hidden line-table:block' : undefined },
    ...(showTax ? [{ id: 'tax', label: t('orders.create.columns.tax'), text: `${item.tax_rate} %`, className: LINE_NUMBER_INSET }] : []),
  ]
  return (
    <div role="row" className={cn(LINE_ROW, columns)}>
      <LineNumberCell index={index} linked={linked} />
      <div role="cell" className="col-span-3 min-w-0 line-table:col-span-1 line-table:py-1.5">
        <p className="font-medium [overflow-wrap:anywhere]">{item.description}</p>
        <LineFacts item={item} index={index} />
      </div>
      {values.map(({ id, label, text, className }) => (
        <div key={id} role="cell" className={cn('min-w-0', LINE_NUMBER, className)}>
          <CardLabel>{label}</CardLabel>
          <div className={cn(LINE_TEXT, 'line-table:justify-end')}>{text}</div>
        </div>
      ))}
      <TotalCell item={item} label={totalLabel} />
    </div>
  )
}

/** The rate has a column only where it says something: different rates, or one that is not allowed any more. */
function needsTaxColumn(items: readonly InvoiceEditorItem[], allowedTaxRates: readonly number[]) {
  const rates = new Set(items.map((item) => item.tax_rate))
  return rates.size > 1 || [...rates].some((rate) => invoiceTaxRateInvalid(rate, allowedTaxRates))
}

/** The lines of an invoice draft, in the look of the lines of a sales order. */
export function InvoiceLineItemsTable({ items, linkedLines = [], linkedHint, onAddItem, globalDiscount, isMargin = false, readOnly = false, children, ...line }: InvoiceLineItemsTableProps) {
  const { t } = useTranslation('sales')
  const totalLabel = t(isMargin ? 'invoiceEditor.lineItemsTable.total' : 'orders.create.columns.total')
  const billed = [...items, ...linkedLines]
  const showTax = needsTaxColumn(billed, line.allowedTaxRates)
  const columns = LINE_COLUMNS[readOnly ? 'locked' : 'editable'][showTax ? 'withTax' : 'plain']
  return (
    <PageCard flush title={t('orders.create.lineItems')}>
      <div className="@container">
        <div role="table" aria-label={t('invoiceEditor.lineItemsTable.tableAria')} data-quiet-lines="">
          <LineHeaderRow columns={columns} state={false} tax={showTax} editable={!readOnly} totalLabel={totalLabel} />
          {items.map((item, index) => (
            <Fragment key={item.tempId}>
              {readOnly ? (
                <ReadOnlyLine totalLabel={totalLabel} item={item} index={index} columns={columns} showTax={showTax} />
              ) : (
                <EditableLine {...line} totalLabel={totalLabel} item={item} index={index} columns={columns} showTax={showTax} isLastLine={items.length <= 1} />
              )}
              {linkedLines.filter((linked) => linked.linked_line_id === item.id).map((linked) => (
                <ReadOnlyLine key={linked.tempId} linked totalLabel={totalLabel} item={linked} index={index} columns={columns} showTax={showTax} />
              ))}
            </Fragment>
          ))}
        </div>
        {linkedHint && linkedLines.length > 0 ? <p className="px-4 pt-3 text-sm text-muted-foreground">{linkedHint}</p> : null}
        {invoiceTotalIsNegative(billed, globalDiscount) ? (
          <p role="alert" className="px-4 pt-3 text-sm text-destructive">{t('invoiceEditor.lineItemsTable.errors.totalNegative')}</p>
        ) : null}
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-4 py-3 empty:hidden">
          {readOnly ? null : (
            <Button variant="outline" onClick={onAddItem}>
              <Plus aria-hidden="true" /> {t('invoiceEditor.lineItemsTable.addLine')}
            </Button>
          )}
          {children}
        </div>
      </div>
    </PageCard>
  )
}
