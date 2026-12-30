import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

export interface CancelCustomerNotice {
  email: string | null
  checked: boolean
  message: string
  onCheckedChange: (checked: boolean) => void
  onMessageChange: (message: string) => void
}

/** AUT-3784, AUT-4148: offers to email the cancellation, or says to call where no address is confirmed. */
export function CancelOrderCustomerNotice({ notice, disabled }: { notice: CancelCustomerNotice | null; disabled: boolean }) {
  const { t } = useTranslation('workshop')
  const checkboxId = useId()
  const messageId = useId()

  if (!notice) return null
  if (!notice.email) {
    return (
      <p className="text-sm font-medium" data-testid="cancel-order-call-customer">
        {t('statusMenu.dialog.callCustomer')}
      </p>
    )
  }

  return (
    <div className="space-y-2" data-testid="cancel-order-customer-notice">
      <div className="flex min-h-11 items-center gap-3">
        <Checkbox
          id={checkboxId}
          checked={notice.checked}
          disabled={disabled}
          onCheckedChange={(value) => notice.onCheckedChange(value === true)}
        />
        <Label htmlFor={checkboxId} className="flex min-h-11 min-w-0 flex-col justify-center gap-0.5">
          <span>{t('statusMenu.dialog.notify')}</span>
          <span className="break-all text-xs font-normal text-muted-foreground">{notice.email}</span>
        </Label>
      </div>
      {notice.checked ? (
        <div className="space-y-1.5">
          <Label htmlFor={messageId}>{t('statusMenu.dialog.message')}</Label>
          <Textarea
            id={messageId}
            rows={3}
            maxLength={500}
            value={notice.message}
            disabled={disabled}
            onChange={(event) => notice.onMessageChange(event.target.value)}
          />
        </div>
      ) : null}
    </div>
  )
}
