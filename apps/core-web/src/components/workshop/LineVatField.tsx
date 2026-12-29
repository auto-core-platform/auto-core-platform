import { useContext, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { cn } from '@/lib/utils'
import { LineTaxRatesContext } from './line-tax-rates-context'

export interface LineVat {
  taxRate?: number
  taxReason?: string | null
}

interface LineVatFieldProps extends LineVat {
  lineName: string
  readOnly: boolean
  onChange: (vat: LineVat) => void
}

/** VAT rate of one saved order line; a 0 % line asks for the reason printed on the invoice. */
export function LineVatField({ taxRate, taxReason, lineName, readOnly, onChange }: LineVatFieldProps) {
  const rates = useContext(LineTaxRatesContext)
  const { t } = useTranslation('workshop')
  const id = useId()
  if (taxRate === undefined || !rates) return null
  if (readOnly) {
    return (
      <div className='text-xs text-muted-foreground'>
        {t('taskLineEditor.vatLabel')} {taxRate} %{taxReason ? ` · ${taxReason}` : ''}
      </div>
    )
  }
  return (
    <div className={cn('flex items-center gap-2', taxRate === 0 && 'flex-wrap')}>
      <label htmlFor={id} className='text-xs text-muted-foreground'>{t('taskLineEditor.vatLabel')}</label>
      <select
        id={id}
        className={`${mobileNativeSelectClass} min-h-11 w-auto min-w-24 pointer-fine:h-8 pointer-fine:min-h-8 pointer-fine:py-0`}
        aria-label={t('taskLineEditor.vatAria', { name: lineName })}
        value={taxRate}
        onChange={(event) => onChange({ taxRate: Number(event.target.value) })}
      >
        {[...new Set([...rates, taxRate])].map((rate) => (
          <option key={rate} value={rate} disabled={!rates.includes(rate)}>
            {rate} %
          </option>
        ))}
      </select>
      {taxRate === 0 && (
        <ReasonInput
          key={taxReason ?? ''}
          lineName={lineName}
          value={taxReason ?? ''}
          onCommit={(reason) => onChange({ taxReason: reason })}
        />
      )}
    </div>
  )
}

function ReasonInput({ lineName, value, onCommit }: { lineName: string; value: string; onCommit: (reason: string) => void }) {
  const { t } = useTranslation('workshop')
  const listId = useId()
  const [draft, setDraft] = useState(value)
  const commit = () => {
    if (draft.trim() !== value) onCommit(draft.trim())
  }
  return (
    <>
      <Input
        className='min-h-11 min-w-0 flex-1 basis-48'
        list={listId}
        maxLength={300}
        aria-required
        aria-label={t('taskLineEditor.vatReasonAria', { name: lineName })}
        placeholder={t('taskLineEditor.vatReason')}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
        }}
      />
      <datalist id={listId}>
        {[t('taskLineEditor.vatReasonVatGroup'), t('taskLineEditor.vatReasonPassThrough')].map((preset) => (
          <option key={preset} value={preset}>
            {preset}
          </option>
        ))}
      </datalist>
    </>
  )
}
