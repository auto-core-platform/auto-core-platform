import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Label } from '@/components/ui/label'
import { useIsBelowWidth } from '@/hooks/use-mobile'

/** Below Tailwind `sm` the credit-line tables do not fit the dialog, so each line is a card (AUT-2953). */
export function useCreditLineCards() {
  return useIsBelowWidth(640)
}

/** One credit line on a phone: description, what is left, then the inputs beside the gross amount. */
export function CreditNoteLineCard({
  description,
  details,
  fields,
  error,
  gross,
}: {
  description: ReactNode
  details: ReactNode
  fields: Array<{ id: string; label: string; input: ReactNode }>
  /** An error that belongs to the whole line; a single field shows its own below its input. */
  error?: ReactNode
  gross: string
}) {
  const { t } = useTranslation('finance')
  return (
    <li className="space-y-2 rounded-lg border p-3" data-testid="credit-line-card">
      <div className="break-words text-sm font-medium">{description}</div>
      <p className="text-xs text-muted-foreground">{details}</p>
      <div className="flex items-start gap-3">
        {fields.map((field) => (
          <div key={field.id} className="flex min-w-0 flex-1 flex-col gap-1">
            <Label htmlFor={field.id}>{field.label}</Label>
            {field.input}
          </div>
        ))}
        <div className="shrink-0 space-y-1 text-right">
          <p className="text-sm font-medium leading-none">{t('creditNotes.createDialog.lineGross')}</p>
          <p className="flex min-h-11 items-center justify-end text-sm tabular-nums" data-testid="credit-line-gross">
            {gross}
          </p>
        </div>
      </div>
      {error}
    </li>
  )
}
