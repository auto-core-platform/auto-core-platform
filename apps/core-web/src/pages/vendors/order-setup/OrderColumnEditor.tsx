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

/** Options that only one kind of field has. */
function FieldOptions({ column, id, onChange }: ColumnProps) {
  const { t } = useTranslation('finance')
  if (column.field === 'fixed') {
    return <TextInput id={`${id}-text`} label={t('orderSetup.fixedText')} value={column.text ?? ''} onChange={(text) => onChange({ text })} />
  }
  if (column.field === 'quantity') {
    return (
      <SelectField
        id={`${id}-decimal`}
        label={t('orderSetup.decimalSign')}
        value={column.decimalSeparator ?? ','}
        options={[{ value: ',', label: ',' }, { value: '.', label: '.' }]}
        onChange={(value) => onChange({ decimalSeparator: value as ',' | '.' })}
      />
    )
  }
  if (column.field === 'wantedDate') {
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
  if (column.field === 'partNumber') {
    return (
      <label className='flex min-h-11 items-center gap-2'>
        <input type='checkbox' checked={column.stripSeparators ?? false} onChange={(event) => onChange({ stripSeparators: event.target.checked })} />
        {t('orderSetup.stripSeparators')}
      </label>
    )
  }
  return null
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
}: {
  columns: OrderFileSpec['columns']
  onChange: (columns: OrderFileSpec['columns']) => void
}) {
  const { t } = useTranslation('finance')
  const patch = (index: number, change: Partial<OrderFileColumn>) =>
    onChange(columns.map((column, i) => (i === index ? { ...column, ...change } : column)))

  return (
    <fieldset className='space-y-3'>
      <legend className='text-sm font-medium'>{t('orderSetup.columns')}</legend>
      {columns.map((column, index) => {
        const id = `order-column-${index}`
        const number = index + 1
        return (
          <div key={id} className='space-y-2 rounded-md border p-3' data-testid='order-column'>
            <div className='grid gap-2 sm:grid-cols-2'>
              <SelectField
                id={`${id}-field`}
                label={t('orderSetup.column', { number })}
                value={column.field}
                options={ORDER_FIELDS.map((field) => ({ value: field, label: t(`orderSetup.fields.${field}`) }))}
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
      <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => onChange([...columns, { field: 'partNumber' }])}>
        {t('orderSetup.addColumn')}
      </Button>
    </fieldset>
  )
}
