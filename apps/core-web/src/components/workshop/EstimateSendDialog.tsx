import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { useCustomer, useUpdateCustomer } from '@/api/customers'
import type { components } from '@/api/generated/openapi'
import type { WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import type { Customer } from '@/api/types'
import { getErrorBody } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import {
  getMissingCustomerFields,
  isAddressField,
  missingCustomerFieldLabels,
  type MissingCustomerField,
} from '@/lib/customer-identity-error'

/** How the version reaches the customer: an emailed link, or printed and handed over at the counter. */
export type EstimateSendChannel = 'EMAIL' | 'IN_PERSON'

export type EstimateSendCustomer = components['schemas']['WorkshopCustomerSummaryDto']

export function describeSendError(error: unknown): string {
  const body = getErrorBody(error)
  const code = body?.code
  if (code) {
    const key = `estimateSend.errors.${code}`
    if (i18n.exists(key, { ns: 'workshop' })) {
      return String(i18n.t(key as never, { ns: 'workshop' }))
    }
  }
  return i18n.t('estimateSend.genericError', { ns: 'workshop' })
}

function SendErrorAlert({
  message,
  missingFields,
  customerId,
}: {
  message: string
  missingFields: MissingCustomerField[]
  customerId?: string
}) {
  const { t } = useTranslation('workshop')
  return (
    <Alert variant='destructive'>
      <AlertDescription>{message}</AlertDescription>
      {missingFields.length > 0 && customerId && (
        <Link
          to={`/customers/${encodeURIComponent(customerId)}`}
          className='inline-flex min-h-11 items-center font-medium underline underline-offset-2'
        >
          {missingFields.some(isAddressField) ? t('issueConfirm.addAddress') : t('issueConfirm.openCustomer')}
        </Link>
      )}
    </Alert>
  )
}

function describeSendFailure(
  error: unknown,
  missing: MissingCustomerField[],
  t: (key: 'issueConfirm.customerIncomplete', options: { fields: string }) => string,
): string {
  if (missing.length === 0) return describeSendError(error)
  return t('issueConfirm.customerIncomplete', { fields: missingCustomerFieldLabels(missing, (key) => String(i18n.t(key))) })
}

interface EstimateSendDialogProps {
  version: WorkshopEstimateVersionSummary | null
  customer: EstimateSendCustomer | null
  isSending: boolean
  /** Sends the version. Rejects with the API error, which the dialog shows. */
  onSend: (version: WorkshopEstimateVersionSummary, channel: EstimateSendChannel) => Promise<void>
  onClose: () => void
}

interface BodyProps extends Omit<EstimateSendDialogProps, 'version'> {
  version: WorkshopEstimateVersionSummary
}

function EstimateSendDialogBody({ version, customer, isSending, onSend, onClose }: BodyProps) {
  const { t } = useTranslation('workshop')
  const customerQuery = useCustomer<Customer>(customer?.id ?? '')
  const updateCustomer = useUpdateCustomer()
  const [emailConfirmed, setEmailConfirmed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [missingFields, setMissingFields] = useState<MissingCustomerField[]>([])
  const [working, setWorking] = useState<EstimateSendChannel | null>(null)

  const email = (customerQuery.data?.email ?? customer?.email ?? '').trim()
  const hasEmail = email.length > 0
  const contactConfirmedOnServer = customerQuery.data?.contact_email_ok === true
  const needsConfirmation = hasEmail && !contactConfirmedOnServer
  const busy = working !== null || isSending
  const canPrint = !busy
  const canEmail = !busy && hasEmail && !customerQuery.isLoading && !(needsConfirmation && !emailConfirmed)

  const handleSend = async (channel: EstimateSendChannel) => {
    setError(null)
    setMissingFields([])
    setWorking(channel)
    try {
      if (channel === 'EMAIL' && needsConfirmation && customer) {
        await updateCustomer.mutateAsync({ id: customer.id, data: { contact_email_ok: true } })
      }
      await onSend(version, channel)
    } catch (sendError: unknown) {
      const missing = getMissingCustomerFields(sendError)
      setMissingFields(missing)
      setError(describeSendFailure(sendError, missing, t))
    } finally {
      setWorking(null)
    }
  }

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t('estimateSend.title', { version: version.version })}</DialogTitle>
        <DialogDescription>{t('estimateSend.description')}</DialogDescription>
      </DialogHeader>

      <div className='space-y-4 text-sm'>
        <dl className='space-y-1'>
          <div className='flex gap-2'>
            <dt className='text-muted-foreground'>{t('estimateSend.recipient')}</dt>
            <dd className='min-w-0 break-words font-medium'>{hasEmail ? email : '—'}</dd>
          </div>
          <div className='flex gap-2'>
            <dt className='text-muted-foreground'>{t('estimateSend.validity')}</dt>
            <dd className='font-medium'>{t('estimateSend.validityValue')}</dd>
          </div>
        </dl>

        {!hasEmail && <p className='text-muted-foreground'>{t('estimateSend.emailMissing')}</p>}

        {needsConfirmation && (
          <div className='flex items-start gap-2'>
            <Checkbox
              id='estimate-send-email-confirmed'
              checked={emailConfirmed}
              disabled={busy}
              onCheckedChange={(checked) => setEmailConfirmed(checked === true)}
            />
            <Label htmlFor='estimate-send-email-confirmed' className='font-normal leading-snug'>
              {t('estimateSend.emailConfirmed')}
            </Label>
          </div>
        )}

        {error && <SendErrorAlert message={error} missingFields={missingFields} customerId={customer?.id} />}
      </div>

      <DialogFooter className='sm:flex-wrap sm:space-x-0 sm:gap-2'>
        <Button variant='outline' className='min-h-11' onClick={onClose} disabled={busy}>
          {t('estimateSend.cancel')}
        </Button>
        <Button variant='outline' className='min-h-11' onClick={() => void handleSend('EMAIL')} disabled={!canEmail}>
          {working === 'EMAIL' ? t('estimateSend.sending') : t('estimateSend.sendEmail')}
        </Button>
        <Button className='min-h-11' onClick={() => void handleSend('IN_PERSON')} disabled={!canPrint}>
          {working === 'IN_PERSON' ? t('estimateSend.sending') : t('estimateSend.printHandOver')}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

/**
 * Send dialog for a DRAFT Kostenvoranschlag. The body mounts per open version, so its state starts fresh each time.
 * The customer's contact confirmation is read from the customer record, which the order summary does not carry.
 */
export function EstimateSendDialog({ version, ...rest }: EstimateSendDialogProps) {
  return (
    <Dialog
      open={version !== null}
      onOpenChange={(open) => {
        if (!open) rest.onClose()
      }}
    >
      {version && <EstimateSendDialogBody key={version.id} version={version} {...rest} />}
    </Dialog>
  )
}
