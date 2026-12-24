import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  type WebhookEndpoint,
  useCreateWebhookEndpoint,
  useRevokeWebhookEndpoint,
  useRotateWebhookEndpoint,
  useEnableWebhookEndpoint,
  useTestPingWebhookEndpoint,
  useWebhookEndpoints,
  useWebhookEventTypes,
} from '@/api/webhook-endpoints'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { getErrorMessage } from '@/lib/error-utils'
import {
  WEBHOOK_BUTTON_CLASS,
  WebhookConfirmDialog,
  WebhookCreateDialog,
  WebhookRow,
  WebhookSecretDialog,
  type SecretReveal,
  type WebhookFormValues,
} from './webhook-settings-parts'
import type { WebhookPingEntry } from './webhook-ping-text'

const EMPTY_FORM: WebhookFormValues = { name: '', url: '', events: [] }

/**
 * Settings tab for webhook endpoints (AUT-1158). OWNER and ADMIN see it while public_api_write is on. The signing
 * secret lives only in this component's state while its dialog is open; mutation results are reset right away.
 */
export function WebhooksSettingsTab() {
  const { t } = useTranslation('settings')
  const { data, error, isLoading, refetch } = useWebhookEndpoints()
  const eventTypes = useWebhookEventTypes()
  const createMutation = useCreateWebhookEndpoint()
  const rotateMutation = useRotateWebhookEndpoint()
  const revokeMutation = useRevokeWebhookEndpoint()
  const pingMutation = useTestPingWebhookEndpoint()
  const enableMutation = useEnableWebhookEndpoint()

  const [createOpen, setCreateOpen] = React.useState(false)
  const [form, setForm] = React.useState<WebhookFormValues>(EMPTY_FORM)
  const [formError, setFormError] = React.useState<string | null>(null)
  const [reveal, setReveal] = React.useState<SecretReveal | null>(null)
  const [rotateTargetId, setRotateTargetId] = React.useState<string | null>(null)
  const [revokeTarget, setRevokeTarget] = React.useState<WebhookEndpoint | null>(null)

  const [pings, setPings] = React.useState<Record<string, WebhookPingEntry>>({})

  const endpoints = data?.data ?? []
  // Read from the list, so the dialog shows a grace period that started after it was opened.
  const rotateTarget = endpoints.find((endpoint) => endpoint.id === rotateTargetId) ?? null

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!form.name.trim()) return setFormError(t('webhooks.createDialog.nameRequired'))
    if (!form.url.trim()) return setFormError(t('webhooks.createDialog.urlRequired'))

    setFormError(null)
    try {
      const created = await createMutation.mutateAsync({
        name: form.name.trim(),
        url: form.url.trim(),
        eventTypes: form.events,
      })
      createMutation.reset()
      setCreateOpen(false)
      setReveal({ secret: created.secret, rotated: false })
    } catch (mutationError) {
      setFormError(getErrorMessage(mutationError, t('webhooks.toast.createFailed')))
    }
  }

  const handleRotate = async () => {
    if (!rotateTarget) return
    try {
      const rotated = await rotateMutation.mutateAsync({
        id: rotateTarget.id,
        invalidatePreviousSecret: Boolean(rotateTarget.previousSecretExpiresAt),
      })
      rotateMutation.reset()
      setRotateTargetId(null)
      setReveal({ secret: rotated.secret, rotated: true })
    } catch (mutationError) {
      toast.error(getErrorMessage(mutationError, t('webhooks.toast.rotateFailed')))
      // E.g. rotated elsewhere meanwhile: reload so the dialog warns before the next confirm.
      void refetch()
    }
  }

  const handleRevoke = async () => {
    if (!revokeTarget) return
    try {
      await revokeMutation.mutateAsync(revokeTarget.id)
      toast.success(t('webhooks.toast.revoked'))
      setRevokeTarget(null)
    } catch (mutationError) {
      toast.error(getErrorMessage(mutationError, t('webhooks.toast.revokeFailed')))
    }
  }

  const handleEnable = async (endpoint: WebhookEndpoint) => {
    try {
      await enableMutation.mutateAsync(endpoint.id)
      toast.success(t('webhooks.toast.enabled'))
    } catch (mutationError) {
      toast.error(getErrorMessage(mutationError, t('webhooks.toast.enableFailed')))
    }
  }

  const handlePing = async (endpoint: WebhookEndpoint) => {
    try {
      const result = await pingMutation.mutateAsync(endpoint.id)
      setPings((current) => ({ ...current, [endpoint.id]: { result, at: new Date().toISOString() } }))
      if (result.delivered) toast.success(t('webhooks.toast.pingDelivered'))
      else toast.error(t('webhooks.toast.pingFailed'))
    } catch (mutationError) {
      setPings((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== endpoint.id)))
      toast.error(getErrorMessage(mutationError, t('webhooks.toast.pingFailed')))
    }
  }

  const copySecret = async (secret: string) => {
    try {
      await navigator.clipboard.writeText(secret)
      toast.success(t('webhooks.toast.copied'))
      return true
    } catch {
      toast.error(t('webhooks.toast.copyFailed'))
      return false
    }
  }

  return (
    <div className='space-y-6'>
      <div className='flex items-center justify-end gap-3'>
        <InfoHint label={t('webhooks.infoLabel')}>{t('webhooks.info')}</InfoHint>
        <Button
          className={WEBHOOK_BUTTON_CLASS}
          onClick={() => {
            setForm(EMPTY_FORM)
            setFormError(null)
            setCreateOpen(true)
          }}
        >
          {t('webhooks.createButton')}
        </Button>
      </div>

      {error ? (
        <div className='flex items-center justify-between gap-4 rounded-lg border border-destructive px-4 py-3 text-sm text-destructive'>
          <span>{getErrorMessage(error, t('webhooks.loadFailed'))}</span>
          <Button variant='outline' size='sm' className={WEBHOOK_BUTTON_CLASS} onClick={() => void refetch()}>
            {t('webhooks.retry')}
          </Button>
        </div>
      ) : null}

      {!isLoading && !error && endpoints.length === 0 ? (
        <p className='rounded-lg border p-6 text-center text-sm text-muted-foreground'>{t('webhooks.emptyState')}</p>
      ) : null}

      <ul className='space-y-3'>
        {endpoints.map((endpoint) => (
          <WebhookRow
            key={endpoint.id}
            endpoint={endpoint}
            pingPending={pingMutation.isPending}
            lastPing={pings[endpoint.id]}
            enablePending={enableMutation.isPending}
            onEnable={() => void handleEnable(endpoint)}
            onRotate={() => setRotateTargetId(endpoint.id)}
            onPing={() => void handlePing(endpoint)}
            onRevoke={() => setRevokeTarget(endpoint)}
          />
        ))}
      </ul>

      <WebhookCreateDialog
        open={createOpen}
        values={form}
        error={formError}
        pending={createMutation.isPending}
        eventCatalog={eventTypes.data?.data.map((entry) => entry.type) ?? []}
        eventCatalogFailed={eventTypes.isError}
        onChange={setForm}
        onOpenChange={setCreateOpen}
        onSubmit={handleCreate}
      />
      <WebhookSecretDialog reveal={reveal} onCopy={copySecret} onClose={() => setReveal(null)} />
      <WebhookConfirmDialog
        kind='rotateDialog'
        target={rotateTarget}
        pending={rotateMutation.isPending}
        onConfirm={() => void handleRotate()}
        onClose={() => setRotateTargetId(null)}
      />
      <WebhookConfirmDialog
        kind='revokeDialog'
        target={revokeTarget}
        pending={revokeMutation.isPending}
        onConfirm={() => void handleRevoke()}
        onClose={() => setRevokeTarget(null)}
      />
    </div>
  )
}
