import { useId, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import type { DiscountMode } from '@/components/workshop/line-discount'
import { cn } from '@/lib/utils'
import { discountLimit } from './checkout-discount-errors'

type Props = Omit<ComponentProps<typeof Input>, 'value'> & {
  value: string
  mode: DiscountMode | null
  /** The most a EUR discount may be. */
  lineAmount?: number
  /** Shows the "%" inside the field. */
  percentSuffix?: boolean
}

/** A discount field of the billing: an invalid entry is named right below it (AUT-4063). */
export function CheckoutDiscountInput({ mode, lineAmount = 0, percentSuffix, className, ...props }: Props) {
  const { t } = useTranslation('workshop')
  const errorId = useId()
  const max = props.disabled ? null : discountLimit(mode, props.value, lineAmount)
  return (
    <div className='w-full min-w-0 md:w-[110px]'>
      <div className='relative'>
        <Input
          {...props}
          className={cn('h-8 w-full min-w-0 text-right max-md:h-11', className)}
          data-checkout-discount=''
          inputMode='decimal'
          placeholder='0'
          aria-invalid={max !== null || undefined}
          aria-describedby={max === null ? undefined : errorId}
        />
        {percentSuffix && (
          <span aria-hidden='true' className='pointer-events-none absolute inset-y-0 right-2 flex items-center text-xs text-muted-foreground'>%</span>
        )}
      </div>
      {max !== null && (
        <p id={errorId} role='alert' className='mt-1 text-right text-xs text-destructive'>
          {t('checkoutSummary.discountRange', { max })}
        </p>
      )}
    </div>
  )
}
