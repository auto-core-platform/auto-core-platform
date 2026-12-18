import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAutosignMutation, AUTOSIGN_KINDS, type AutosignConnection } from '@/api/autosign-connections'
import { useLegalEntities } from '@/api/site-admin'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogFooter } from '@/components/ui/dialog'
import { AutosignDialogShell } from './AutosignDialogShell'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { createBlockedReason, EMPTY_CREATE_FORM, isBaseUrlRejected, toggleValue, type AutosignCreateForm } from './autosign-view'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  connections: AutosignConnection[]
}

/** New connection for one legal entity. An existing open connection of that entity is retired in the same step. */
export function AutosignCreateDialog({ open, onOpenChange, connections }: Props) {
  const { t } = useTranslation('settings')
  const entities = useLegalEntities({ enabled: open })
  const create = useAutosignMutation<AutosignConnection>(t('autosign.toast.actionFailed'))
  const [form, setForm] = React.useState<AutosignCreateForm>(EMPTY_CREATE_FORM)
  const [urlError, setUrlError] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [idempotencyKey, setIdempotencyKey] = React.useState(() => crypto.randomUUID())

  React.useEffect(() => {
    if (!open) return
    setForm(EMPTY_CREATE_FORM)
    setUrlError(null)
    setError(null)
    setIdempotencyKey(crypto.randomUUID())
  }, [open])

  const existing = connections.find((c) => c.legalEntityId === form.legalEntityId && c.retiredAt === null)
  const blocked = createBlockedReason(form)
  const reason = blocked ? t(`autosign.disabled.create.${blocked}`) : undefined
  const set = (patch: Partial<AutosignCreateForm>) => setForm((prev) => ({ ...prev, ...patch }))

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (blocked) return
    setUrlError(null)
    setError(null)
    try {
      await create.mutateAsync({
        kind: 'create',
        idempotencyKey,
        payload: {
          legalEntityId: form.legalEntityId,
          baseUrl: form.baseUrl.trim(),
          apiUserId: form.apiUserId.trim(),
          apiKey: form.apiKey,
          enabledKinds: form.kinds,
          ...(existing ? { replacesConnectionId: existing.id } : {}),
        },
      })
      onOpenChange(false)
      toast.success(t('autosign.toast.created'))
    } catch (mutationError) {
      if (isBaseUrlRejected(mutationError)) setUrlError(t('autosign.createDialog.baseUrlRejected'))
      else setError(getErrorMessage(mutationError, t('autosign.toast.actionFailed')))
    }
  }

  return (
    <AutosignDialogShell open={open} onOpenChange={onOpenChange} title={t('autosign.createDialog.title')}>
        <form onSubmit={submit} className='space-y-4' autoComplete='off'>
          <div className='space-y-2'>
            <Label htmlFor='autosign-entity' className={REQUIRED_LABEL_CLASS}>{t('autosign.fields.legalEntity')}</Label>
            <Select value={form.legalEntityId} onValueChange={(value) => set({ legalEntityId: value })}>
              <SelectTrigger id='autosign-entity' aria-required='true' className='min-h-11'><SelectValue placeholder={t('autosign.createDialog.entityPlaceholder')} /></SelectTrigger>
              <SelectContent>
                {(entities.data ?? []).filter((entity) => entity.is_active).map((entity) => (
                  <SelectItem key={entity.id} value={entity.id}>{entity.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {existing ? <p className='text-xs text-muted-foreground'>{t('autosign.createDialog.replaces')}</p> : null}
          </div>
          <div className='space-y-2'>
            <Label htmlFor='autosign-url' className={REQUIRED_LABEL_CLASS}>{t('autosign.fields.baseUrl')}</Label>
            <Input id='autosign-url' className='min-h-11' inputMode='url' placeholder='https://sign.example.at' aria-required='true' value={form.baseUrl} onChange={(event) => set({ baseUrl: event.target.value })} {...fieldInvalidProps('autosign-url-error', urlError)} />
            <FieldError id='autosign-url-error' message={urlError} />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='autosign-user' className={REQUIRED_LABEL_CLASS}>{t('autosign.fields.apiUser')}</Label>
            <Input id='autosign-user' className='min-h-11' aria-required='true' maxLength={200} value={form.apiUserId} onChange={(event) => set({ apiUserId: event.target.value })} />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='autosign-key' className={REQUIRED_LABEL_CLASS}>{t('autosign.fields.apiKey')}</Label>
            <Input id='autosign-key' type='password' className='min-h-11' aria-required='true' autoComplete='new-password' maxLength={512} value={form.apiKey} onChange={(event) => set({ apiKey: event.target.value })} />
          </div>
          <fieldset className='space-y-2'>
            <legend className='text-sm font-medium'>{t('autosign.fields.flows')}</legend>
            {AUTOSIGN_KINDS.map((kind) => (
              <div key={kind} className='flex min-h-11 items-center gap-2'>
                <Checkbox id={`autosign-kind-${kind}`} checked={form.kinds.includes(kind)} onCheckedChange={(checked) => set({ kinds: toggleValue(form.kinds, kind, checked === true) })} />
                <Label htmlFor={`autosign-kind-${kind}`}>{t(`autosign.kinds.${kind}`)}</Label>
              </div>
            ))}
          </fieldset>
          {error ? <p role='alert' className='text-sm text-destructive'>{error}</p> : null}
          <DialogFooter className='flex-col items-stretch gap-1 sm:flex-col sm:items-end'>
            <Button type='submit' className='min-h-11' disabled={Boolean(blocked) || create.isPending} aria-describedby={disabledReasonDescribedBy('autosign-create-reason', reason)}>
              {create.isPending ? t('autosign.createDialog.creating') : t('autosign.createDialog.submit')}
            </Button>
            <DisabledReason id='autosign-create-reason' reason={reason} className='sm:text-right' />
          </DialogFooter>
        </form>
    </AutosignDialogShell>
  )
}
