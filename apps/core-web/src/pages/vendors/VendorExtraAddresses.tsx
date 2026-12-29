import { useTranslation } from 'react-i18next'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  ADDRESS_PARTS,
  MAX_EXTRA_ADDRESSES,
  emptyAddress,
  type AddressDraftRow,
  type AddressPart,
} from './vendor-ordering'

const MAX_LENGTH: Record<AddressPart, number> = { label: 120, street: 200, zip: 20, city: 100, country: 2 }
const KINDS = ['RETURN', 'PICKUP'] as const

type Props = {
  rows: AddressDraftRow[]
  canEdit: boolean
  onChange: (rows: AddressDraftRow[]) => void
}

/** Return and pickup addresses of a supplier (AUT-3723). Changes stay local until the card is saved. */
export function VendorExtraAddresses({ rows, canEdit, onChange }: Props) {
  const { t } = useTranslation('finance')
  const setPart = (index: number, part: AddressPart, value: string) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, [part]: value } : row)))

  return (
    <div className='grid gap-3'>
      <div className='text-sm font-medium'>{t('vendors.detail.ordering.addresses')}</div>
      {rows.length === 0 && (
        <p className='text-sm text-muted-foreground'>{t('vendors.detail.ordering.noAddresses')}</p>
      )}
      {rows.map((row, index) => {
        const title = `${t(`vendors.detail.ordering.kinds.${row.kind}`)} ${index + 1}`
        return (
          <fieldset key={index} className='grid min-w-0 gap-2 rounded-md border p-3'>
            <legend className='px-1 text-sm font-medium'>{title}</legend>
            {ADDRESS_PARTS.map((part) => {
              const id = `vendor-extra-address-${index}-${part}`
              return (
                <div key={part} className='grid gap-1'>
                  <Label htmlFor={id}>{t(`vendors.detail.ordering.parts.${part}`)}</Label>
                  <Input
                    id={id}
                    value={row[part]}
                    maxLength={MAX_LENGTH[part]}
                    readOnly={!canEdit}
                    className='max-sm:min-h-11'
                    onChange={(event) => setPart(index, part, event.target.value)}
                  />
                </div>
              )
            })}
            {canEdit && (
              <Button
                type='button'
                variant='ghost'
                className='justify-self-start max-sm:min-h-11'
                data-action-exempt='ui-state'
                aria-label={t('vendors.detail.ordering.removeAria', { title })}
                onClick={() => onChange(rows.filter((_, i) => i !== index))}
              >
                <Trash2 className='h-4 w-4' />
                {t('vendors.detail.ordering.remove')}
              </Button>
            )}
          </fieldset>
        )
      })}
      {canEdit && rows.length < MAX_EXTRA_ADDRESSES && (
        <div className='flex flex-wrap gap-2'>
          {KINDS.map((kind) => (
            <Button
              key={kind}
              type='button'
              variant='outline'
              className='max-sm:min-h-11'
              data-action-exempt='ui-state'
              onClick={() => onChange([...rows, emptyAddress(kind)])}
            >
              <Plus className='h-4 w-4' />
              {t(`vendors.detail.ordering.add.${kind}`)}
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}
