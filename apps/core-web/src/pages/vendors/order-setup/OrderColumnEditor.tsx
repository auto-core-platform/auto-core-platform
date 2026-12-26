import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import type { OrderFileColumn, OrderFileSpec } from '@/api/order-files'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { moveColumn, ORDER_FIELDS } from './order-format-draft'
import { SelectField } from './SelectField'

type ColumnProps = {
  column: OrderFileColumn
  id: string
  onChange: (patch: Partial<OrderFileColumn>) => void
}

function TextInput({ id, label, value, onChange, type = 'text' }: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  type?: 'text' | 'number'
}) {
  return (
    <div className='space-y-1'>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type={type} className='min-h-11' value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}

function FixedOptions({ column, id, onChange }: ColumnProps) {
  const { t } = useTranslation('finance')
  return <TextInput id={`${id}-text`} label={t('orderSetup.fixedText')} value={column.text ?? ''} onChange={(text) => onChange({ text })} />
}

function BackOrderOptions({ column, id, onChange }: ColumnProps) {
  const { t } = useTranslation('finance')
  return (
    <>
      <TextInput id={`${id}-yes`} label={t('orderSetup.yesText')} value={column.yesText ?? 'J'} onChange={(yesText) => onChange({ yesText })} />
      <TextInput id={`${id}-no`} label={t('orderSetup.noText')} value={column.noText ?? 'N'} onChange={(noText) => onChange({ noText })} />
    </>
  )
}

function DateOptions({ column, id, onChange }: ColumnProps) {
  const { t } = useTranslation('finance')
  return (
    <SelectField
      id={`${id}-date`}
      label={t('orderSetup.dateFormat')}
      value={column.dateFormat ?? 'DD.MM.YYYY'}
      options={['DD.MM.YYYY', 'YYYY-MM-DD', 'YYYYMMDD'].map((value) => ({ value, label: value }))}
      onChange={(value) => onChange({ dateFormat: value as OrderFileColumn['dateFormat'] })}
    />
  )
}

function PartNumberOptions({ column, onChange }: ColumnProps) {
  const { t } = useTranslation('finance')
  return (
    <>
      <CheckField label={t('orderSetup.stripSeparators')} checked={column.stripSeparators ?? false} onChange={(stripSeparators) => onChange({ stripSeparators })} />
      <CheckField label={t('orderSetup.dropBrandPrefix')} checked={column.dropBrandPrefix ?? false} onChange={(dropBrandPrefix) => onChange({ dropBrandPrefix })} />
    </>
  )
}

/** Options that only one kind of field has. */
const FIELD_OPTIONS: Partial<Record<OrderFileColumn['field'], (props: ColumnProps) => ReactNode>> = {
  fixed: FixedOptions,
  quantity: QuantityOptions,
  totalQuantity: QuantityOptions,
  backOrder: BackOrderOptions,
  wantedDate: DateOptions,
  orderDate: DateOptions,
  partNumber: PartNumberOptions,
}

function FieldOptions(props: ColumnProps) {
  const Options = FIELD_OPTIONS[props.column.field]
  return Options ? <Options {...props} /> : null
}

function QuantityOptions({ column, id, onChange }: ColumnProps) {
  const { t } = useTranslation('finance')
  return (
    <>
      <SelectField
        id={`${id}-decimal`}
        label={t('orderSetup.decimalSign')}
        value={column.decimalSeparator ?? ','}
        options={[{ value: ',', label: ',' }, { value: '.', label: '.' }]}
        onChange={(value) => onChange({ decimalSeparator: value as ',' | '.' })}
      />
      <div className='space-y-1'>
        <Label htmlFor={`${id}-factor`}>{t('orderSetup.factor')}</Label>
        {/* Keeps what is typed: "1" is the start of "1000" and is only refused on save. */}
        <Input
          id={`${id}-factor`}
          inputMode='numeric'
          className='min-h-11'
          value={column.factor ?? ''}
          onChange={(event) => {
            const digits = event.target.value.replace(/\D/g, '')
            onChange({ factor: digits ? Number(digits) : undefined })
          }}
        />
      </div>
    </>
  )
}

function CheckField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className='flex min-h-11 items-center gap-2'>
      <input type='checkbox' checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  )
}

function LayoutOptions({ column, id, onChange }: ColumnProps) {
  const { t } = useTranslation('finance')
  return (
    <>
      <TextInput
        id={`${id}-length`}
        type='number'
        label={t('orderSetup.length')}
        value={column.length ? String(column.length) : ''}
        onChange={(value) => onChange({ length: Number.parseInt(value, 10) || undefined })}
      />
      <SelectField
        id={`${id}-pad`}
        label={t('orderSetup.padding')}
        value={column.pad ?? 'none'}
        options={(['none', 'left', 'right'] as const).map((value) => ({ value, label: t(`orderSetup.pads.${value}`) }))}
        onChange={(value) => onChange({ pad: value as OrderFileColumn['pad'] })}
      />
      <TextInput id={`${id}-padchar`} label={t('orderSetup.padChar')} value={column.padChar ?? ''} onChange={(value) => onChange({ padChar: value.slice(-1) || undefined })} />
    </>
  )
}

export function OrderColumnEditor({
  columns,
  onChange,
  legend,
  addLabel,
  idPrefix = 'order-column',
  fields = ORDER_FIELDS,
}: {
  columns: OrderFileSpec['columns']
  onChange: (columns: OrderFileSpec['columns']) => void
  legend?: string
  addLabel?: string
  idPrefix?: string
  fields?: OrderFileColumn['field'][]
}) {
  const { t } = useTranslation('finance')
  const patch = (index: number, change: Partial<OrderFileColumn>) =>
    onChange(columns.map((column, i) => (i === index ? { ...column, ...change } : column)))

  return (
    <fieldset className='space-y-3'>
      <legend className='text-sm font-medium'>{legend ?? t('orderSetup.columns')}</legend>
      {columns.map((column, index) => {
        const id = `${idPrefix}-${index}`
        const number = index + 1
        return (
          <div key={id} className='space-y-2 rounded-md border p-3' data-testid='order-column'>
            <div className='grid gap-2 sm:grid-cols-2'>
              <SelectField
                id={`${id}-field`}
                label={t('orderSetup.column', { number })}
                value={column.field}
                options={fields.map((field) => ({ value: field, label: t(`orderSetup.fields.${field}`) }))}
                onChange={(field) => patch(index, { field: field as OrderFileColumn['field'] })}
              />
              <TextInput id={`${id}-header`} label={t('orderSetup.headerText')} value={column.header ?? ''} onChange={(header) => patch(index, { header: header || undefined })} />
              <FieldOptions column={column} id={id} onChange={(change) => patch(index, change)} />
              <LayoutOptions column={column} id={id} onChange={(change) => patch(index, change)} />
            </div>
            <div className='flex justify-end gap-1'>
              <Button type='button' variant='ghost' size='icon' className='min-h-11 min-w-11' data-action-exempt='ui-state' aria-label={t('orderSetup.moveUp', { number })} onClick={() => onChange(moveColumn(columns, index, -1))}>
                <ArrowUp className='h-4 w-4' />
              </Button>
              <Button type='button' variant='ghost' size='icon' className='min-h-11 min-w-11' data-action-exempt='ui-state' aria-label={t('orderSetup.moveDown', { number })} onClick={() => onChange(moveColumn(columns, index, 1))}>
                <ArrowDown className='h-4 w-4' />
              </Button>
              <Button type='button' variant='ghost' size='icon' className='min-h-11 min-w-11' data-action-exempt='ui-state' aria-label={t('orderSetup.removeColumn', { number })} onClick={() => onChange(columns.filter((_, i) => i !== index))}>
                <X className='h-4 w-4' />
              </Button>
            </div>
          </div>
        )
      })}
      <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => onChange([...columns, { field: fields.includes('partNumber') ? 'partNumber' : fields[0] }])}>
        {addLabel ?? t('orderSetup.addColumn')}
      </Button>
    </fieldset>
  )
}
