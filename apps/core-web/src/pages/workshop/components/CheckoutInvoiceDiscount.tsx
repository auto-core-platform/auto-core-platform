import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import type { UpdateInvoiceDiscountPayload } from '@/api/invoices'
import { DiscountModeSelect } from '@/components/workshop/LineDiscountField'
import type { DiscountMode } from '@/components/workshop/line-discount'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { formatCheckoutAmount } from './checkout-vat'
import { finalPricePayload, invoiceDiscountPayload, storedInvoiceDiscount } from './invoice-discount-input'

const FIELD = 'h-8 w-full text-right max-md:h-11 md:w-[140px]'

/** A field that keeps what was typed until the draft answers, then shows the stored value again. */
function useDraftText(stored: string) {
  const [typed, setTyped] = useState<string | null>(null)
  const [seen, setSeen] = useState(stored)
  if (seen !== stored) {
    setSeen(stored)
    setTyped(null)
  }
  return { text: typed ?? stored, typed, setTyped }
}

type Props = {
  invoice: Invoice
  onSave: (payload: UpdateInvoiceDiscountPayload) => Promise<boolean>
  onInvalid?: (invalid: boolean) => void
}

/** A refused entry blocks the invoice buttons while it stands, as on the line discounts (AUT-4063). */
function useBlockWhile(blocked: boolean, onInvalid: Props['onInvalid']) {
  useEffect(() => {
    if (!blocked) return
    onInvalid?.(true)
    return () => onInvalid?.(false)
  }, [blocked, onInvalid])
}

/** AUT-4064: one discount over the whole draft, or the agreed final price; the server computes both. */
function DiscountFields({ invoice, onSave, onInvalid }: Props) {
  const { t } = useTranslation('workshop')
  const stored = storedInvoiceDiscount(invoice)
  const [chosen, setMode] = useState<DiscountMode | null>(null)
  const mode = chosen ?? stored.mode
  const discount = useDraftText(stored.text)
  const price = useDraftText('')
  const [invalid, setInvalid] = useState<'discount' | 'price' | null>(null)
  const [refused, setRefused] = useState(false)
  useBlockWhile(invalid !== null || refused, onInvalid)
  const type = (setTyped: (text: string) => void, text: string) => {
    setInvalid(null)
    setRefused(false)
    setTyped(text)
  }

  const send = async (field: 'discount' | 'price', payload: UpdateInvoiceDiscountPayload | null) => {
    setInvalid(payload ? null : field)
    if (!payload) return
    const saved = await onSave(payload)
    // A refused value stays in its field, next to the reason the save shows.
    setRefused(!saved)
    if (saved) (field === 'price' ? price : discount).setTyped(null)
  }
  const commitDiscount = (nextMode: DiscountMode) => {
    if (discount.typed === null && nextMode === stored.mode) return
    if (!discount.text.trim() && !invoice.global_discount_type) return
    void send('discount', invoiceDiscountPayload(nextMode, discount.text))
  }
  const commitPrice = () => {
    if (!price.typed?.trim()) return setInvalid(null)
    void send('price', finalPricePayload(price.typed))
  }

  return (
    <div className='ml-auto w-full max-w-sm space-y-2 md:pr-4' data-testid='checkout-invoice-discount'>
      <div className='flex flex-wrap items-center justify-between gap-2 text-sm'>
        <span className='flex items-center gap-1'>
          <span className='text-muted-foreground'>{t('invoiceDiscount.label')}</span>
          <InfoHint label={t('invoiceDiscount.hintLabel')}>{t('invoiceDiscount.info')}</InfoHint>
        </span>
        <span className='flex items-center gap-2'>
          <Input
            className={FIELD}
            inputMode='decimal'
            placeholder='0'
            aria-label={t('invoiceDiscount.label')}
            aria-invalid={invalid === 'discount' || undefined}
            value={discount.text}
            onChange={(event) => type(discount.setTyped, event.target.value)}
            onBlur={() => commitDiscount(mode)}
            onKeyDown={(event) => event.key === 'Enter' && commitDiscount(mode)}
          />
          <DiscountModeSelect
            mode={mode}
            label={t('invoiceDiscount.mode')}
            onChange={(next) => {
              setMode(next)
              commitDiscount(next)
            }}
          />
        </span>
      </div>
      <div className='flex flex-wrap items-center justify-between gap-2 text-sm'>
        <span className='text-muted-foreground'>{t('invoiceDiscount.finalPrice')}</span>
        <Input
          className={FIELD}
          inputMode='decimal'
          aria-label={t('invoiceDiscount.finalPrice')}
          aria-invalid={invalid === 'price' || undefined}
          placeholder={formatCheckoutAmount(Number(invoice.total_gross))}
          value={price.text}
          onChange={(event) => type(price.setTyped, event.target.value)}
          onBlur={commitPrice}
          onKeyDown={(event) => event.key === 'Enter' && commitPrice()}
        />
      </div>
      {invalid && (
        <p role='alert' className='text-right text-xs text-destructive'>
          {t(invalid === 'price' ? 'invoiceDiscount.invalidPrice' : 'invoiceDiscount.invalid')}
        </p>
      )}
    </div>
  )
}

/** Only a standard-taxed draft takes an invoice discount; before the draft exists one line says from when. */
export function CheckoutInvoiceDiscount({
  invoice,
  locked,
  onSave,
  onInvalid,
}: {
  invoice: Invoice | null | undefined
  locked: boolean
  onSave: Props['onSave'] | undefined
  onInvalid?: Props['onInvalid']
}) {
  const { t } = useTranslation('workshop')
  if (locked || !onSave) return null
  if (!invoice) {
    return (
      <p className='text-right text-xs text-muted-foreground' data-testid='checkout-invoice-discount-later'>
        {t('invoiceDiscount.afterDraft')}
      </p>
    )
  }
  if (invoice.status !== 'DRAFT' || (invoice.tax_mode ?? 'STANDARD') !== 'STANDARD') return null
  return <DiscountFields key={invoice.id} invoice={invoice} onSave={onSave} onInvalid={onInvalid} />
}
