import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

import { readCategoryRate } from './category-rate'

type CategoryRateInputProps = Omit<React.ComponentProps<typeof Input>, 'type' | 'value'> & {
  id: string
  value: string
  /** Text for unreadable input; defaults to the hourly rate wording. */
  invalidText?: string
}

/** Money field for a category rate: German or English notation, unreadable text is flagged at the field. */
export const CategoryRateInput = React.forwardRef<HTMLInputElement, CategoryRateInputProps>(
  function CategoryRateInput({ id, value, className, invalidText, ...props }, ref) {
    const { t } = useTranslation('settings')
    const invalid = readCategoryRate(value) === undefined
    const errorId = `${id}-error`
    return (
      <>
        <Input
          {...props}
          ref={ref}
          id={id}
          value={value}
          type="text"
          inputMode="decimal"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          className={cn(className, invalid && 'border-destructive')}
        />
        {invalid ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {invalidText ?? t('labor.categories.invalidRate')}
          </p>
        ) : null}
      </>
    )
  },
)
