import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'

/** The bill does not match the file: posting needs a reason, which is stored with the bill. */
export function EInvoiceReasonField({ field }: { field: { value: string; onChange: (value: string) => void } | null }) {
  const { t } = useTranslation('finance')
  const id = useId()
  if (!field) return null
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium text-destructive">{t('purchaseBills.eInvoice.post.clarify')}</p>
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>
        {t('purchaseBills.eInvoice.post.reasonLabel')}
      </Label>
      <Textarea
        id={id}
        aria-required="true"
        maxLength={500}
        rows={2}
        value={field.value}
        onChange={(event) => field.onChange(event.target.value)}
      />
    </div>
  )
}
