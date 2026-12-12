import * as React from 'react'
import { Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { WebhookEndpoint, WebhookEndpointListItem } from '@/api/webhook-endpoints'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatDateTime } from '@/lib/format'
import { WebhookEventPicker } from './webhook-event-picker'
import { webhookState } from './webhook-endpoint-form'
import { pingResultText, type WebhookPingEntry } from './webhook-ping-text'
import { WebhookDeliveriesPanel, WebhookDeliverySummary } from './webhook-deliveries'

export const WEBHOOK_BUTTON_CLASS = 'max-sm:min-h-11'

export type SecretReveal = { secret: string; rotated: boolean }

export function WebhookRow(props: {
  endpoint: WebhookEndpointListItem
  pingPending: boolean
  lastPing?: WebhookPingEntry
  onEnable: () => void
  enablePending: boolean
  onRotate: () => void
  onPing: () => void
  onRevoke: () => void
}) {
  const { t } = useTranslation('settings')
  const { endpoint } = props
  const state = webhookState(endpoint)

  return (
    <li data-testid='webhook-row' className='space-y-3 rounded-lg border bg-card p-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='min-w-0 break-words font-medium'>{endpoint.name}</span>
        <div className='flex flex-wrap gap-1'>
          <Badge data-testid='webhook-state' variant={state === 'enabled' ? 'default' : 'outline'}>{t(`webhooks.state.${state}`)}</Badge>
          {endpoint.previousSecretActive ? <Badge variant='outline'>{t('webhooks.rotationActive')}</Badge> : null}
        </div>
      </div>
      <code className='block break-all font-mono text-xs'>{endpoint.url}</code>
      <div className='flex flex-wrap gap-1'>
        {endpoint.eventTypes.length === 0 ? (
          <Badge variant='outline'>{t('webhooks.allEvents')}</Badge>
        ) : (
          endpoint.eventTypes.map((type) => (
            <Badge
              key={type}
              variant='outline'
              data-testid={endpoint.unknownEventTypes.includes(type) ? 'webhook-unknown-event' : undefined}
              className={endpoint.unknownEventTypes.includes(type) ? 'border-destructive text-destructive' : undefined}
            >
              {type}
            </Badge>
          ))
        )}
      </div>
      {endpoint.unknownEventTypes.length > 0 ? (
        <p data-testid='webhook-unknown-events-note' className='text-xs text-destructive'>
          {t('webhooks.unknownEvents')}
        </p>
      ) : null}
      {state === 'disabled' && endpoint.disabledReason ? (
        <p data-testid='webhook-disabled-reason' className='text-xs text-destructive'>
          {t(`webhooks.disabledReason.${endpoint.disabledReason}`)}
          {endpoint.disabledAt ? ` · ${formatDateTime(endpoint.disabledAt)}` : ''}
        </p>
      ) : null}
      <p className='text-xs text-muted-foreground'>
        {endpoint.createdByEmail ?? t('webhooks.unknownCreator')} · {formatDateTime(endpoint.createdAt)}
      </p>
      <WebhookDeliverySummary stats={endpoint} />
      <WebhookDeliveriesPanel endpointId={endpoint.id} canReplay={state !== 'revoked'} deadCount={endpoint.deadCount} />
      <WebhookPingResult entry={state === 'revoked' ? undefined : props.lastPing} />
      {state === 'revoked' ? null : (
        <div className='flex flex-wrap gap-2'>
          {state === 'disabled' ? (
            <Button size='sm' className={WEBHOOK_BUTTON_CLASS} disabled={props.enablePending} onClick={props.onEnable}>
              {t('webhooks.actions.enable')}
            </Button>
          ) : null}
          <Button variant='outline' size='sm' className={WEBHOOK_BUTTON_CLASS} onClick={props.onRotate}>
            {t('webhooks.actions.rotate')}
          </Button>
          <Button variant='outline' size='sm' className={WEBHOOK_BUTTON_CLASS} disabled={props.pingPending} onClick={props.onPing}>
            {t('webhooks.actions.testPing')}
          </Button>
          <Button variant='outline' size='sm' className={WEBHOOK_BUTTON_CLASS} onClick={props.onRevoke}>
            {t('webhooks.actions.revoke')}
          </Button>
        </div>
      )}
    </li>
  )
}

function WebhookPingResult({ entry }: { entry?: WebhookPingEntry }) {
  const { t } = useTranslation('settings')
  return (
    <div role='status'>
      {entry ? (
        <p
          data-testid='webhook-ping-result'
          className={`text-xs ${entry.result.delivered ? 'text-muted-foreground' : 'text-destructive'}`}
        >
          {t('webhooks.ping.label')}: {pingResultText(entry.result, t)} · {formatDateTime(entry.at)}
        </p>
      ) : null}
    </div>
  )
}

export type WebhookFormValues = { name: string; url: string; events: string[] }

export function WebhookCreateDialog(props: {
  open: boolean
  values: WebhookFormValues
  error: string | null
  pending: boolean
  eventCatalog: readonly string[]
  eventCatalogFailed: boolean
  onChange: (values: WebhookFormValues) => void
  onOpenChange: (open: boolean) => void
  onSubmit: (event: React.FormEvent) => void
}) {
  const { t } = useTranslation('settings')
  const { values, onChange } = props

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('webhooks.createDialog.title')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={props.onSubmit} className='space-y-4'>
          <div className='space-y-2'>
            <Label htmlFor='webhook-name'>{t('webhooks.createDialog.name')}</Label>
            <Input
              id='webhook-name'
              value={values.name}
              maxLength={120}
              placeholder={t('webhooks.createDialog.namePlaceholder')}
              onChange={(event) => onChange({ ...values, name: event.target.value })}
            />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='webhook-url'>{t('webhooks.createDialog.url')}</Label>
            <Input
              id='webhook-url'
              type='url'
              inputMode='url'
              value={values.url}
              maxLength={2048}
              placeholder={t('webhooks.createDialog.urlPlaceholder')}
              onChange={(event) => onChange({ ...values, url: event.target.value })}
            />
          </div>
          <WebhookEventPicker
            catalog={props.eventCatalog}
            selected={values.events}
            loadFailed={props.eventCatalogFailed}
            onChange={(events) => onChange({ ...values, events })}
          />
          {props.error ? (
            <p role='alert' className='text-sm text-destructive'>
              {props.error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type='submit' className={WEBHOOK_BUTTON_CLASS} disabled={props.pending}>
              {props.pending ? t('webhooks.createDialog.creating') : t('webhooks.createDialog.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function WebhookSecretDialog(props: {
  reveal: SecretReveal | null
  onCopy: (secret: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation('settings')
  const { reveal } = props

  return (
    <Dialog open={reveal !== null} onOpenChange={(open) => { if (!open) props.onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {reveal?.rotated ? t('webhooks.secretDialog.rotatedTitle') : t('webhooks.secretDialog.createdTitle')}
          </DialogTitle>
        </DialogHeader>
        <div className='space-y-2'>
          <Label htmlFor='webhook-secret'>{t('webhooks.secretDialog.label')}</Label>
          <div className='flex flex-wrap gap-2 sm:flex-nowrap'>
            <Input
              id='webhook-secret'
              readOnly
              value={reveal?.secret ?? ''}
              className='font-mono text-xs'
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              type='button'
              variant='outline'
              className={WEBHOOK_BUTTON_CLASS}
              onClick={() => {
                if (reveal) props.onCopy(reveal.secret)
              }}
            >
              <Copy className='mr-2 h-4 w-4' aria-hidden='true' />
              {t('webhooks.secretDialog.copy')}
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button className={WEBHOOK_BUTTON_CLASS} onClick={props.onClose}>
            {t('webhooks.secretDialog.done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Confirmation for rotate and revoke: `kind` picks the copy. */
export function WebhookConfirmDialog(props: {
  kind: 'rotateDialog' | 'revokeDialog'
  target: WebhookEndpoint | null
  pending: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  const { t } = useTranslation(['settings', 'common'])

  return (
    <AlertDialog open={props.target !== null} onOpenChange={(open) => { if (!open) props.onClose() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(`webhooks.${props.kind}.title`)}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(`webhooks.${props.kind}.description`, { name: props.target?.name ?? '' })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className={WEBHOOK_BUTTON_CLASS}>{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            className={WEBHOOK_BUTTON_CLASS}
            disabled={props.pending}
            onClick={(event) => {
              event.preventDefault()
              props.onConfirm()
            }}
          >
            {t(`webhooks.${props.kind}.confirm`)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
