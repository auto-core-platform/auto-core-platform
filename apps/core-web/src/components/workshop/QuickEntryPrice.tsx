import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { NEW_PRICE_ERROR_ID, type useFreeTextPrice } from './useFreeTextPrice'

/** AUT-4066: the price field of a free-text line, asked for before the line is added. */
export function QuickEntryPrice({
  price,
  inputRef,
  onAdd,
}: {
  price: ReturnType<typeof useFreeTextPrice>[0]
  inputRef: ReturnType<typeof useFreeTextPrice>[1]
  onAdd: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <div>
      <label className='flex items-center gap-2 text-xs text-muted-foreground'>
        {t(price.isLabor ? 'taskLineEditor.newRateLabel' : 'taskLineEditor.colUnitPrice')}
        <Input
          ref={inputRef}
          value={price.text}
          onChange={(event) => price.change(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.ctrlKey || event.metaKey) return
            event.preventDefault()
            onAdd()
          }}
          aria-label={t(price.isLabor ? 'taskLineEditor.newRateAria' : 'taskLineEditor.newPriceAria')}
          aria-required={price.isLabor || undefined}
          aria-invalid={price.error ? true : undefined}
          aria-describedby={price.error ? NEW_PRICE_ERROR_ID : undefined}
          inputMode='decimal'
          enterKeyHint='done'
          placeholder='€'
          className='h-11 w-28 text-right pointer-fine:h-9'
        />
      </label>
      {price.error && (
        <p id={NEW_PRICE_ERROR_ID} role='alert' className='mt-1 text-xs text-destructive'>
          {t(`taskLineEditor.error.${price.error}`)}
        </p>
      )}
    </div>
  )
}
