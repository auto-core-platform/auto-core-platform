import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useReturnChannel, useSendSupplierReturn, type SupplierReturn, type SupplierReturnChannel } from '@/api/supplier-returns'
import { createSupplierReturnActions, type ReturnRunContext } from '@/features/actions/supplier-return-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { SelectField } from '@/pages/vendors/order-setup/SelectField'
import { ReturnDialog, TextField } from './ReturnDialog'

type Via = 'EMAIL' | 'FILE' | 'PORTAL' | 'MANUAL'
const WAYS: Via[] = ['EMAIL', 'FILE', 'PORTAL', 'MANUAL']

function FileButton({ record, runContext }: { record: SupplierReturn; runContext: ReturnRunContext }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  return (
    <RegistryActionButton
      action={createSupplierReturnActions(t).file}
      record={record}
      runContext={runContext}
      access={access}
      className='min-h-11 w-full'
    />
  )
}

function PortalFields({ url, reference, onReference }: { url: string | null; reference: string; onReference: (value: string) => void }) {
  const { t } = useTranslation('finance')
  return (
    <>
      {url && (
        <a className='inline-flex min-h-11 items-center underline' href={url} target='_blank' rel='noopener noreferrer'>
          {t('supplierReturns.send.openPortal')}
        </a>
      )}
      <TextField id='send-reference' required label={t('supplierReturns.send.reference')} value={reference} onChange={onReference} />
    </>
  )
}

/** What the chosen way still needs, and the request it sends. */
function sendRequest(via: Via, recipient: string, reference: string) {
  if (via === 'EMAIL') return { missing: recipient.trim() ? null : ('email' as const), body: { via, recipient: recipient.trim() } }
  if (via === 'PORTAL') return { missing: reference.trim() ? null : ('reference' as const), body: { via, portalReference: reference.trim() } }
  return { missing: null, body: { via } }
}

function SendForm({ record, channel, runContext, onClose }: {
  record: SupplierReturn
  channel: SupplierReturnChannel
  runContext: ReturnRunContext
  onClose: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const send = useSendSupplierReturn(record.id)
  // The way this brand is ordered comes preselected.
  const [via, setVia] = useState<Via>(channel.method)
  const [recipient, setRecipient] = useState(record.vendorEmail ?? '')
  const [reference, setReference] = useState('')
  const { missing, body } = sendRequest(via, recipient, reference)

  const submit = async () => {
    await send.mutateAsync({ ...body, language: i18n.language.startsWith('en') ? 'en' : 'de' })
    toast.success(t('supplierReturns.send.done'))
  }

  return (
    <ReturnDialog
      title={t('supplierReturns.detail.send')}
      submitLabel={t(via === 'EMAIL' ? 'supplierReturns.send.email' : 'supplierReturns.send.mark')}
      reason={missing ? t(`supplierReturns.problems.${missing}`) : null}
      pending={send.isPending}
      onSubmit={submit}
      onClose={onClose}
    >
      <SelectField
        id='send-via'
        label={t('supplierReturns.send.via')}
        value={via}
        options={WAYS.filter((way) => way !== 'FILE' || channel.method === 'FILE').map((way) => ({ value: way, label: t(`supplierReturns.via.${way}`) }))}
        onChange={(value) => setVia(value as Via)}
      />
      {via === 'EMAIL' && <TextField id='send-recipient' type='email' required label={t('supplierReturns.send.recipient')} value={recipient} onChange={setRecipient} />}
      {via === 'FILE' && <FileButton record={record} runContext={runContext} />}
      {via === 'PORTAL' && <PortalFields url={channel.portalUrl} reference={reference} onReference={setReference} />}
      <p className='text-sm text-muted-foreground'>{t('supplierReturns.send.stockHint')}</p>
    </ReturnDialog>
  )
}

export function SendDialog({ record, runContext, onClose }: { record: SupplierReturn; runContext: ReturnRunContext; onClose: () => void }) {
  const channel = useReturnChannel(record.id)
  if (!channel.data && !channel.isError) return null
  return <SendForm record={record} channel={channel.data ?? { method: 'EMAIL', portalUrl: null }} runContext={runContext} onClose={onClose} />
}
