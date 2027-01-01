import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import type { UpdateInvoiceDiscountPayload } from '@/api/invoices'
import { DiscountModeSelect } from '@/components/workshop/LineDiscountField'
import type { DiscountMode } from '@/components/workshop/line-discount'
import { useDiscountMode } from '@/components/workshop/use-discount-mode'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { formatCheckoutAmount } from './checkout-vat'
import { DiscountTakeoverLine, type UpcomingDiscount } from './DiscountTakeoverLine'
import { finalPricePayload, invoiceDiscountPayload, storedInvoiceDiscount } from './invoice-discount-input'

const FIELD = 'h-8 w-full text-right max-md:h-11 md:w-[140px]'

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

function FieldError({ text }: { text: string }) {
  return (
    <p role='alert' className='text-right text-xs text-destructive'>
      {text}
    </p>
  )
}

/**
 * One field: it keeps what was typed until the draft answers, then shows the stored value again. Its
 * error is its own, so leaving the other field never lifts the block on the invoice buttons.
 */
function useEntry(stored: string, onSave: Props['onSave']) {
  const [typed, setTyped] = useState<string | null>(null)
  const [error, setError] = useState<'invalid' | 'refused' | null>(null)
  const [seen, setSeen] = useState(stored)
  if (seen !== stored) {
    setSeen(stored)
    setTyped(null)
    setError(null)
  }
  const type = (text: string) => {
    setTyped(text)
    setError(null)
  }
  const send = async (payload: UpdateInvoiceDiscountPayload | null) => {
    setError(payload ? null : 'invalid')
    if (!payload) return
    // A refused value stays in its field, next to the reason the save shows.
    if (await onSave(payload)) setTyped(null)
    else setError('refused')
  }
  const clearError = () => setError(null)
  return { text: typed ?? stored, typed, error, type, send, clearError }
}

/** AUT-4064: one discount over the whole draft, or the agreed final price; the server computes both. */
function DiscountFields({ invoice, onSave, onInvalid }: Props) {
  const { t, i18n } = useTranslation('workshop')
  const stored = storedInvoiceDiscount(invoice, i18n.language)
  const saved = `${invoice.global_discount_type}/${invoice.global_discount_value}`
  const [mode, setMode] = useDiscountMode(stored.mode, saved)
  const discount = useEntry(stored.text, onSave)
  const price = useEntry('', onSave)
  useBlockWhile(discount.error !== null || price.error !== null, onInvalid)

  const commitDiscount = (nextMode: DiscountMode) => {
    // Back on the stored value and unit: an error from another unit no longer applies.
    if (discount.typed === null && nextMode === stored.mode) return discount.clearError()
    if (!discount.text.trim() && !invoice.global_discount_type) return
    void discount.send(invoiceDiscountPayload(nextMode, discount.text, i18n.language))
  }
  const commitPrice = () => {
    if (!price.typed?.trim()) return
    void price.send(finalPricePayload(price.typed, i18n.language))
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
            aria-invalid={discount.error === 'invalid' || undefined}
            value={discount.text}
            onChange={(event) => discount.type(event.target.value)}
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
      {invoice.discount_takeover && <DiscountTakeoverLine takeover={invoice.discount_takeover} />}
      <div className='flex flex-wrap items-center justify-between gap-2 text-sm'>
        <span className='text-muted-foreground'>{t('invoiceDiscount.finalPrice')}</span>
        <Input
          className={FIELD}
          inputMode='decimal'
          aria-label={t('invoiceDiscount.finalPrice')}
          aria-invalid={price.error === 'invalid' || undefined}
          placeholder={formatCheckoutAmount(Number(invoice.total_gross))}
          value={price.text}
          onChange={(event) => price.type(event.target.value)}
          onBlur={commitPrice}
          onKeyDown={(event) => event.key === 'Enter' && commitPrice()}
        />
      </div>
      {discount.error === 'invalid' && <FieldError text={t('invoiceDiscount.invalid')} />}
      {price.error === 'invalid' && <FieldError text={t('invoiceDiscount.invalidPrice')} />}
    </div>
  )
}

/** Only a standard-taxed draft takes an invoice discount; before the draft exists one line says from when. */
export function CheckoutInvoiceDiscount({
  invoice,
  locked,
  onSave,
  onInvalid,
  upcomingDiscount,
}: {
  invoice: Invoice | null | undefined
  locked: boolean
  onSave: Props['onSave'] | undefined
  onInvalid?: Props['onInvalid']
  /** AUT-4829: what the next draft takes over from the credited invoice. */
  upcomingDiscount?: UpcomingDiscount | null
}) {
  const { t } = useTranslation('workshop')
  if (locked || !onSave) return null
  if (!invoice) {
    return (
      <>
        {upcomingDiscount && <DiscountTakeoverLine {...upcomingDiscount} />}
        <p className='text-right text-xs text-muted-foreground' data-testid='checkout-invoice-discount-later'>
          {t('invoiceDiscount.afterDraft')}
        </p>
      </>
    )
  }
  if (invoice.status !== 'DRAFT' || (invoice.tax_mode ?? 'STANDARD') !== 'STANDARD') return null
  return <DiscountFields key={invoice.id} invoice={invoice} onSave={onSave} onInvalid={onInvalid} />
}
