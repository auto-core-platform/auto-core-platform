import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { formatQuantity } from '@/lib/format'
import type { approveQtyIssue } from './stock-transfer-detail-logic'

type TransferQtyInputProps = Omit<ComponentProps<typeof Input>, 'onChange' | 'type' | 'max'> & {
  value: string
  onValueChange: (value: string) => void
  issue: ReturnType<typeof approveQtyIssue>
  /** Upper limit named by the `aboveRequested` message. */
  max?: string
  errorId: string
}

/**
 * Quantity field of a transfer position in German writing. A text field on purpose: `type="number"` reads
 * "1.200" as 1,2. A refused entry is explained directly below it.
 */
export function TransferQtyInput({ value, onValueChange, issue, max, errorId, ...inputProps }: TransferQtyInputProps) {
  const { t } = useTranslation(['inventory'])

  return (
    <div className="space-y-1">
      <Input
        {...inputProps}
        inputMode="decimal"
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        aria-invalid={issue ? true : inputProps['aria-invalid']}
        aria-describedby={issue ? errorId : undefined}
      />
      {issue ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {t(`inventory:quantityField.${issue}`, { max: formatQuantity(max) })}
        </p>
      ) : null}
    </div>
  )
}
