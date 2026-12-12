import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { TenantApiKey, TenantApiKeyCreated } from '@/api/api-keys'
import { useRenewTenantApiKey } from '@/api/api-keys'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { getErrorMessage } from '@/lib/error-utils'

import { ApiKeyExpiryPicker } from './ApiKeyExpiryPicker'
import {
  DEFAULT_EXPIRY_CHOICE,
  DEFAULT_GRACE_PERIOD_DAYS,
  GRACE_PERIOD_DAYS,
  resolveExpiresAt,
  type ExpiryChoice,
} from './api-key-expiry'

type RenewApiKeyDialogProps = {
  target: TenantApiKey | null
  onClose: () => void
  onRenewed: (created: TenantApiKeyCreated) => void
}

/** "Erneuern": issues a new key with the same name and scopes; the old one runs on for the grace period. */
export function RenewApiKeyDialog({ target, onClose, onRenewed }: RenewApiKeyDialogProps) {
  const { t } = useTranslation('settings')
  const renewMutation = useRenewTenantApiKey()
  const [grace, setGrace] = React.useState<number>(DEFAULT_GRACE_PERIOD_DAYS)
  const [choice, setChoice] = React.useState<ExpiryChoice>(DEFAULT_EXPIRY_CHOICE)
  const [customDate, setCustomDate] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!target) return
    setGrace(DEFAULT_GRACE_PERIOD_DAYS)
    setChoice(DEFAULT_EXPIRY_CHOICE)
    setCustomDate('')
    setError(null)
  }, [target])

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!target) return

    const expiresAt = resolveExpiresAt(choice, customDate)
    if (choice === 'custom' && !expiresAt) {
      setError(t('apiKeys.expiry.dateRequired'))
      return
    }

    setError(null)
    try {
      const created = await renewMutation.mutateAsync({
        id: target.id,
        payload: { gracePeriodDays: grace, ...(expiresAt ? { expiresAt } : {}) },
      })
      onRenewed(created)
    } catch (mutationError) {
      setError(getErrorMessage(mutationError, t('apiKeys.toast.renewFailed')))
    }
  }

  return (
    <Dialog open={target !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('apiKeys.renewDialog.title')}</DialogTitle>
          <DialogDescription className='sr-only'>{t('apiKeys.renewDialog.a11y', { name: target?.name ?? '' })}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className='space-y-4'>
          <fieldset className='space-y-2'>
            <legend className='text-sm font-medium'>{t('apiKeys.renewDialog.graceLegend')}</legend>
            <ToggleGroup
              type='single'
              variant='outline'
              className='flex-wrap'
              value={String(grace)}
              onValueChange={(value) => {
                if (value) setGrace(Number(value))
              }}
            >
              {GRACE_PERIOD_DAYS.map((days) => (
                <ToggleGroupItem key={days} value={String(days)} className='h-11 sm:h-9'>
                  {t('apiKeys.renewDialog.graceDays', { count: days })}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </fieldset>
          <ApiKeyExpiryPicker
            idPrefix='api-key-renew'
            choice={choice}
            customDate={customDate}
            onChoiceChange={setChoice}
            onCustomDateChange={setCustomDate}
          />
          {error ? (
            <p role='alert' className='text-sm text-destructive'>
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type='submit' disabled={renewMutation.isPending}>
              {renewMutation.isPending ? t('apiKeys.renewDialog.renewing') : t('apiKeys.renewDialog.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
